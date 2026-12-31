import SwiftUI
import Combine
import AppKit
import Foundation
import IOKit
import IOKit.ps
import Darwin

// Hardware view of existing Mac Health Guard, not a new service or controller.
// No screenshots, model inference, launch/kill, alerts, log scans or permissions.
struct Metrics {
    var observed = Date()
    var ownerAt: Date?; var cpuSource="UNKNOWN"; var memorySource="UNKNOWN"; var cpu: Double?; var ramUsed: Double?; var ramFree: Double?; var pressure: String?
    var gpu: Double?; var swap: Double?; var disk: Double?; var thermal = "UNKNOWN"; var power = "UNKNOWN"
    var model = "UNKNOWN"; var chip = "UNKNOWN"; var memory: Double?; var cores: Int?
    var mlxOwnerPID: Int?; var mlxPID: Int?; var mlxRSS: Double?; var mlxModel: String?; var mlxEndpoint = false
    var ollamaModels: [String]?; var engineStatus = "UNKNOWN"
    var oldGuardReceipt = "UNKNOWN"
}
enum Probe {
    static let home=FileManager.default.homeDirectoryForCurrentUser
    static let guardPath=home.appendingPathComponent(".sina/mac-health/live-pulse-v1.json")
    static let guardReceipt=home.appendingPathComponent(".sina/mac-health/e2e-latest-v1.json")
    static let iso=ISO8601DateFormatter()
    static let frac: ISO8601DateFormatter = { let f=ISO8601DateFormatter(); f.formatOptions=[.withInternetDateTime,.withFractionalSeconds]; return f }()
    static func time(_ v:Any?) -> Date? { guard let s=v as? String else{return nil};return frac.date(from:s) ?? iso.date(from:s) }
    static func number(_ x: Any?, max: Double=Double.greatestFiniteMagnitude)->Double? {guard let n=x as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite, n.doubleValue>=0,n.doubleValue<=max else{return nil};return n.doubleValue}
    static func json(_ data:Data)->[String:Any]? { guard data.count<2_000_000 else{return nil}; return (try? JSONSerialization.jsonObject(with:data)) as? [String:Any] }
    static func file(_ path:URL)->[String:Any]? {guard let size=(try? path.resourceValues(forKeys:[.fileSizeKey]))?.fileSize,size<2_000_000,let data=try? Data(contentsOf:path) else{return nil};return json(data)}
    static func get(_ endpoint:String) async ->[String:Any]? {
        guard let url=URL(string:endpoint),url.host=="127.0.0.1" else{return nil}
        let config=URLSessionConfiguration.ephemeral;config.timeoutIntervalForRequest=3;config.timeoutIntervalForResource=4
        let session=URLSession(configuration:config); defer{session.finishTasksAndInvalidate()}
        var request=URLRequest(url:url);request.cachePolicy = .reloadIgnoringLocalCacheData;request.httpMethod="GET"
        guard let (d,r)=try? await session.data(for:request),(r as? HTTPURLResponse)?.statusCode==200,r.url==url else{return nil};return json(d)
    }
    static func sysString(_ key:String)->String? {var n=0;guard sysctlbyname(key,nil,&n,nil,0)==0,n>0,n<4096 else{return nil};var bytes=[CChar](repeating:0,count:n);guard sysctlbyname(key,&bytes,&n,nil,0)==0 else{return nil};return String(cString:bytes)}
    static func swapUsed()->Double? {var x=xsw_usage();var n=MemoryLayout<xsw_usage>.size;guard sysctlbyname("vm.swapusage",&x,&n,nil,0)==0 else{return nil};return Double(x.xsu_used)/1_073_741_824}
    static func cpuTicks()->[UInt64]? {
        var data=host_cpu_load_info();var count=mach_msg_type_number_t(MemoryLayout<host_cpu_load_info>.size/MemoryLayout<integer_t>.size)
        let result=withUnsafeMutablePointer(to:&data){ptr in ptr.withMemoryRebound(to:integer_t.self,capacity:Int(count)){host_statistics(mach_host_self(),HOST_CPU_LOAD_INFO,$0,&count)}}
        guard result==KERN_SUCCESS else{return nil}
        return [UInt64(data.cpu_ticks.0),UInt64(data.cpu_ticks.1),UInt64(data.cpu_ticks.2),UInt64(data.cpu_ticks.3)]
    }
    static func cpuFallback() async ->Double? {
        guard let a=cpuTicks() else{return nil};try? await Task.sleep(nanoseconds:300_000_000);guard let b=cpuTicks(),zip(a,b).allSatisfy({$1 >= $0}) else{return nil}
        let diff=zip(a,b).map{$1-$0},total=diff.reduce(0,+);guard total>0 else{return nil};return Double(total-diff[2])/Double(total)*100
    }
    static func vmFallback()->(Double,Double)? {
        var v=vm_statistics64();var count=mach_msg_type_number_t(MemoryLayout<vm_statistics64>.size/MemoryLayout<integer_t>.size)
        let result=withUnsafeMutablePointer(to:&v){ptr in ptr.withMemoryRebound(to:integer_t.self,capacity:Int(count)){host_statistics64(mach_host_self(),HOST_VM_INFO64,$0,&count)}}
        var size:vm_size_t=0;guard result==KERN_SUCCESS,host_page_size(mach_host_self(),&size)==KERN_SUCCESS else{return nil}
        let factor=Double(size)/1_073_741_824
        let used=Double(v.active_count)+Double(v.wire_count)+Double(v.compressor_page_count)
        let free=Double(v.free_count)+Double(v.inactive_count)
        return (used*factor,free*factor)
    }
    static func memoryHeadroom()->String? {
        guard let text=command("/usr/bin/memory_pressure",["-Q"]),let regex=try? NSRegularExpression(pattern:#"System-wide memory free percentage: (\d+)%"#),let found=regex.firstMatch(in:text,range:NSRange(text.startIndex...,in:text)),let match=Range(found.range(at:1),in:text) else{return nil}
        return "HEADROOM "+text[match]+"%"
    }
    static func gpuUtil()->Double? {
        var it:io_iterator_t=0;guard IOServiceGetMatchingServices(kIOMainPortDefault,IOServiceMatching("IOAccelerator"),&it)==KERN_SUCCESS else{return nil};defer{IOObjectRelease(it)}
        var samples:[Double]=[]
        while true {let dev=IOIteratorNext(it);if dev==0{break};defer{IOObjectRelease(dev)}
            if let raw=IORegistryEntryCreateCFProperty(dev,"PerformanceStatistics" as CFString,kCFAllocatorDefault,0)?.takeRetainedValue() as? [String:Any],let pct=number(raw["Device Utilization %"],max:100){samples.append(pct)}
        }
        // One integrated GPU on M-series. Never average unrelated adapters.
        return samples.count==1 ? samples[0] : nil
    }
    static func powerSource()->String {guard let x=IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),let s=IOPSGetProvidingPowerSourceType(x)?.takeUnretainedValue() else{return "UNKNOWN"};return s as String}
    static func command(_ executable:String,_ args:[String])->String? {
        let proc=Process(),pipe=Pipe();proc.executableURL=URL(fileURLWithPath:executable);proc.arguments=args
        proc.standardOutput=pipe;proc.standardError=FileHandle.nullDevice
        do{try proc.run()}catch{return nil}
        let end=Date().addingTimeInterval(1.5)
        while proc.isRunning && Date()<end{Thread.sleep(forTimeInterval:0.025)}
        if proc.isRunning{proc.terminate();return nil} // only the bounded telemetry child, never engines
        let bytes=pipe.fileHandleForReading.readDataToEndOfFile();guard proc.terminationStatus==0,bytes.count<8192 else{return nil}
        return String(data:bytes,encoding:.utf8)
    }
    static func mlxOwnerPID()->Int? {
        guard let result=command("/bin/launchctl",["list","com.noetfield.deki.mlx-active"]) else{return nil}
        let pattern=#""?PID"?\s*=\s*(\d+)"#;guard let r=try? NSRegularExpression(pattern:pattern),let match=r.firstMatch(in:result,range:NSRange(result.startIndex...,in:result)),let range=Range(match.range(at:1),in:result) else{return nil}; return Int(result[range])
    }
    static func mlxListenerPID(owner:Int?)->Int? {
        guard let owner=owner,let raw=command("/usr/sbin/lsof",["-n","-P","-iTCP:8080","-sTCP:LISTEN","-t"]) else{return nil}
        let ids=Set(raw.split(whereSeparator: \.isWhitespace).compactMap{Int($0)})
        guard ids.count==1,let pid=ids.first,pid>0 else{return nil}
        if pid==owner{return pid}
        guard let rawParent=command("/bin/ps",["-p",String(pid),"-o","ppid="]),Int(rawParent.trimmingCharacters(in:.whitespacesAndNewlines))==owner else{return nil}
        return pid
    }
    static func rss(_ pid:Int)->Double? {
        guard let result=command("/bin/ps",["-p",String(pid),"-o","rss="]),let kb=Double(result.trimmingCharacters(in:.whitespacesAndNewlines)),kb>0 else{return nil}
        return kb/1_048_576
    }
    static func basename(_ s:String)->String? {
        let n=(s as NSString).lastPathComponent
        guard n.count>0,n.count<160,n.range(of:#"^[A-Za-z0-9_.:-]+$"#,options:.regularExpression) != nil else{return nil};return n
    }
    static func classify(mlxPID:Int?,mlxRSS:Double?,mlxEndpoint:Bool,ollamaModels:[String]?)->String {
        if mlxPID != nil && mlxRSS != nil && mlxEndpoint,let models=ollamaModels {
            return models.isEmpty ? "ONE ENGINE OBSERVED" : "OVERLAP · TWO ENGINES"
        }
        if mlxPID==nil && !mlxEndpoint,let models=ollamaModels,!models.isEmpty {return "OLLAMA RESIDENT · MLX UNKNOWN"}
        return "UNKNOWN"
    }
    static func safeReceipt(_ m:Metrics)->[String:Any] {
        ["schema":"mac-health.hardware-readback.v4.2","observedAt":iso.string(from:m.observed),"guardSampleAt":m.ownerAt.map{iso.string(from:$0)} as Any? ?? NSNull(),"chip":m.chip,"machine":m.model,"memoryGiB":m.memory as Any? ?? NSNull(),"cpuSource":m.cpuSource,"memorySource":m.memorySource,"cpuBusyPct":m.cpu as Any? ?? NSNull(),"gpuDevicePct":m.gpu as Any? ?? NSNull(),"memoryUsedGiB":m.ramUsed as Any? ?? NSNull(),"memoryFreeGiB":m.ramFree as Any? ?? NSNull(),"memoryPressure":m.pressure as Any? ?? NSNull(),"swapUsedGiB":m.swap as Any? ?? NSNull(),"thermal":m.thermal,"power":m.power,"mlxOwnerPID":m.mlxOwnerPID as Any? ?? NSNull(),"mlxPID":m.mlxPID as Any? ?? NSNull(),"mlxRSSGiB":m.mlxRSS as Any? ?? NSNull(),"mlxModel":m.mlxModel as Any? ?? NSNull(),"ollamaResidentModels":m.ollamaModels as Any? ?? NSNull(),"engineStatus":m.engineStatus,"oldGuardE2E":m.oldGuardReceipt,"readOnly":true,"autoClosingEnabled":false]
    }
    static func sample() async ->Metrics {
        var m=Metrics();let p=ProcessInfo.processInfo
        m.memory=Double(p.physicalMemory)/1_073_741_824;m.cores=p.activeProcessorCount;m.model=sysString("hw.model") ?? "UNKNOWN";m.chip=sysString("machdep.cpu.brand_string") ?? "UNKNOWN"
        var owner=file(guardPath)
        let cacheAge=time((owner?["machine_pressure"] as? [String:Any])?["at"]).map{Date().timeIntervalSince($0)} ?? .infinity
        if cacheAge>20 {if let live=await get("http://127.0.0.1:13024/api/mac-health/live"){owner=live}}
        if let mp=owner?["machine_pressure"] as? [String:Any] {
            m.ownerAt=time(mp["at"])
            if let at=m.ownerAt, Date().timeIntervalSince(at)>=0,Date().timeIntervalSince(at)<60 {
                m.cpu=number(mp["system_cpu_busy_pct"],max:100); if m.cpu != nil {m.cpuSource="Existing Guard · system busy"}; m.ramUsed=number(mp["ram_used_gb"],max:(m.memory ?? 0)+1);m.ramFree=number(mp["ram_free_gb"],max:(m.memory ?? 0)+1)
                m.pressure=(mp["memory_pressure_level"] as? String).flatMap{["normal","warning","critical","unknown"].contains($0.lowercased()) ? $0.uppercased():nil}
                m.disk=number(mp["disk_root_pct"],max:100); if m.ramUsed != nil && m.ramFree != nil {m.memorySource="Existing Guard estimate"}
            }
        }
        // Only sample missing or stale Guard fields; no parallel duplicate
        // CPU/memory polling. Native Mach reads have no side effects.
        if m.cpu==nil {m.cpu=await cpuFallback();if m.cpu != nil{m.cpuSource="Mach · live 300ms interval (Guard stale)"}}
        if m.ramUsed==nil || m.ramFree==nil {if let vm=vmFallback(){m.ramUsed=vm.0;m.ramFree=vm.1;m.memorySource="Mach · active+wired+compressor estimate"}}
        if m.pressure==nil {m.pressure=memoryHeadroom()}
        if m.disk==nil,let fs=try? FileManager.default.attributesOfFileSystem(forPath:"/"),let total=number(fs[.systemSize]),let free=number(fs[.systemFreeSize]),total>0,free<=total{m.disk=(total-free)/total*100}
        if let receipt=file(guardReceipt),let at=time(receipt["at"]),let ok=receipt["overall_ok"] as? Bool{
            m.oldGuardReceipt=(ok ? "PASS":"NOT PASSED")+" · "+iso.string(from:at)
        }
        m.gpu=gpuUtil();m.swap=swapUsed();m.power=powerSource()
        switch p.thermalState{case .nominal:m.thermal="NOMINAL";case .fair:m.thermal="FAIR";case .serious:m.thermal="SERIOUS";case .critical:m.thermal="CRITICAL";@unknown default:m.thermal="UNKNOWN"}
        m.mlxOwnerPID=mlxOwnerPID()
        m.mlxPID=mlxListenerPID(owner:m.mlxOwnerPID)
        if let pid=m.mlxPID {m.mlxRSS=rss(pid)}
        async let mlx=get("http://127.0.0.1:8080/v1/models")
        async let ollama=get("http://127.0.0.1:11434/api/ps")
        if let result=await mlx,let rows=result["data"] as? [[String:Any]],rows.count==1,let id=rows.first?["id"] as? String,let name=basename(id){m.mlxEndpoint=true;m.mlxModel=name}
        if let response=await ollama,let rows=response["models"] as? [[String:Any]] {
            let names=rows.compactMap{row in ((row["name"] ?? row["model"]) as? String).flatMap(basename)}
            if names.count==rows.count{m.ollamaModels=names}
        }
        m.engineStatus=classify(mlxPID:m.mlxPID,mlxRSS:m.mlxRSS,mlxEndpoint:m.mlxEndpoint,ollamaModels:m.ollamaModels)
        m.observed=Date();return m
    }
}
@MainActor final class HardwareMonitor:ObservableObject {
    @Published var sample=Metrics()
    @Published var history:[Metrics]=[]
    @Published var events:[String]=[]
    @Published var loading=false
    private var identity:String?
    private var previous:Date?
    func refresh(force:Bool=false){
        guard !loading,(force || NSApp.isActive),previous.map({Date().timeIntervalSince($0)>10}) ?? true else{return}
        loading=true;previous=Date()
        Task{let next=await Task.detached(priority:.utility){await Probe.sample()}.value
            let key="\(next.mlxPID.map(String.init) ?? "?")|\(next.mlxModel ?? "?")|\(next.ollamaModels?.joined(separator:",") ?? "?")"
            if identity != key {events.insert(next.observed.formatted(date:.omitted,time:.standard)+" · "+next.engineStatus+" · "+(next.mlxModel ?? "MLX unknown")+" · Ollama "+(next.ollamaModels.map{$0.isEmpty ? "unloaded":$0.joined(separator:", ")} ?? "unknown"),at:0);events=Array(events.prefix(12));identity=key}
            sample=next;history.append(next);
            // One replace-only, private launch proof. No background telemetry store.
            if history.count==1 {
                let folder=Probe.home.appendingPathComponent("Library/Application Support/MacHealthHardwareV421",isDirectory:true)
                if (try? FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])) != nil,
                   let data=try? JSONSerialization.data(withJSONObject:Probe.safeReceipt(next),options:[.sortedKeys,.prettyPrinted]) {
                    let url=folder.appendingPathComponent("launch-readback.json")
                    try? data.write(to:url,options:.atomic)
                    try? FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:url.path)
                }
            };history=Array(history.suffix(36));loading=false
        }
    }
}
struct Spark:View {
    var points:[Double?];var ceiling:Double;var tint:Color
    var body:some View{GeometryReader{g in Path{path in
        var drawing=false
        for (i,v) in points.enumerated(){guard let x=v else{drawing=false;continue};let pos=CGPoint(x:g.size.width*CGFloat(i)/CGFloat(max(points.count-1,1)),y:g.size.height*(1-CGFloat(min(x/ceiling,1))))
            if drawing{path.addLine(to:pos)}else{path.move(to:pos);drawing=true}
        }
    }.stroke(tint,style:StrokeStyle(lineWidth:2.5,lineCap:.round,lineJoin:.round))}.frame(height:42).accessibilityHidden(true)}
}
struct MetricCard:View {
    var title:String;var value:String;var sub:String;var icon:String;var tint:Color;var history:[Double?]=[];var ceiling:Double=100
    var body:some View{VStack(alignment:.leading,spacing:9){HStack{Image(systemName:icon).foregroundStyle(tint);Text(title).font(.subheadline.weight(.semibold));Spacer()};Text(value).font(.system(size:33,weight:.bold,design:.rounded)).monospacedDigit();Text(sub).font(.caption).foregroundStyle(.secondary);Spark(points:history,ceiling:ceiling,tint:tint)}.padding(17).frame(maxWidth:.infinity,alignment:.leading).background(.thinMaterial,in:RoundedRectangle(cornerRadius:15)).overlay(RoundedRectangle(cornerRadius:15).strokeBorder(Color.secondary.opacity(0.16)))}
}
struct HardwareDashboard:View {
    @StateObject var model=HardwareMonitor()
    private let timer=Timer.publish(every:15,on:.main,in:.common).autoconnect()
    var m:Metrics{model.sample}
    func pct(_ v:Double?)->String{v.map{String(format:"%.0f%%",$0)} ?? "UNKNOWN"}
    func gb(_ v:Double?)->String{v.map{String(format:"%.1f GB",$0)} ?? "UNKNOWN"}
    var overlap:Bool{m.engineStatus.hasPrefix("OVERLAP")}
    var body:some View {
        ScrollView{VStack(alignment:.leading,spacing:20){
            HStack(alignment:.top){VStack(alignment:.leading,spacing:5){Label("MAC HEALTH GUARD  /  HARDWARE 4.2.1",systemImage:"waveform.path.ecg").font(.caption.weight(.bold)).foregroundStyle(.blue);Text("Machine overview").font(.system(size:33,weight:.bold,design:.rounded));Text("\(m.chip) · \(m.model) · \(gb(m.memory)) unified memory").foregroundStyle(.secondary)}
                Spacer();VStack(alignment:.trailing){Button{model.refresh(force:true)}label:{Label(model.loading ? "Refreshing":"Refresh",systemImage:"arrow.clockwise")}.disabled(model.loading);Text("Local, read-only · quiet").font(.caption).foregroundStyle(.secondary)}}
            HStack{Image(systemName:overlap ? "exclamationmark.triangle.fill":"shield.lefthalf.filled");Text(m.engineStatus).fontWeight(.semibold);Spacer();Text(overlap ? "Overlap observed; no automatic action":"Foreground readback only").font(.caption)}.padding(13).background((overlap ? Color.orange:Color.blue).opacity(0.14),in:RoundedRectangle(cornerRadius:11))
            LazyVGrid(columns:[GridItem(.adaptive(minimum:190),spacing:12)],spacing:12){
                MetricCard(title:"CPU utilization",value:pct(m.cpu),sub:m.cpuSource,icon:"cpu",tint:.blue,history:model.history.map{$0.cpu})
                MetricCard(title:"GPU utilization",value:pct(m.gpu),sub:"IOAccelerator · device utilization",icon:"sparkle",tint:.purple,history:model.history.map{$0.gpu})
                MetricCard(title:"Unified memory used",value:gb(m.ramUsed),sub:m.memorySource+" · free/reclaimable "+gb(m.ramFree),icon:"memorychip",tint:.teal,history:model.history.map{$0.ramUsed},ceiling:m.memory ?? 48)
                MetricCard(title:"Swap used",value:gb(m.swap),sub:"Darwin vm.swapusage · actual",icon:"arrow.up.arrow.down",tint:.orange,history:model.history.map{$0.swap},ceiling:max(1,model.history.compactMap{$0.swap}.max() ?? 1))
            }
            Text("Engine residency").font(.title2.weight(.semibold))
            HStack(alignment:.top,spacing:12){
                engine("MLX / Qwen",icon:"cpu",label:m.mlxEndpoint && m.mlxPID != nil && m.mlxRSS != nil ? "PROCESS + ENDPOINT OBSERVED":"UNKNOWN",detail:m.mlxModel ?? "Model endpoint unavailable",extra:"Model PID "+(m.mlxPID.map(String.init) ?? "UNKNOWN")+" · owner "+(m.mlxOwnerPID.map(String.init) ?? "UNKNOWN")+" · RSS "+gb(m.mlxRSS))
                engine("Ollama",icon:"bolt.circle",label:m.ollamaModels.map{$0.isEmpty ? "UNLOADED":"RESIDENT"} ?? "UNKNOWN",detail:m.ollamaModels.map{$0.isEmpty ? "No resident models":$0.joined(separator:", ")} ?? "Read-only status unavailable",extra:"/api/ps · no inference")
            }
            Text("Process RSS is not exclusive GPU weight memory. Configured model identity alone does not establish residency; Ollama /api/ps reports its active models.").font(.caption).foregroundStyle(.secondary)
            LazyVGrid(columns:[GridItem(.adaptive(minimum:155),spacing:12)],spacing:12){
                MetricCard(title:"Memory pressure",value:m.pressure ?? "UNKNOWN",sub:"Guard level or macOS read-only available headroom",icon:"gauge.with.dots.needle.50percent",tint:.teal)
                MetricCard(title:"Thermal state",value:m.thermal,sub:"ProcessInfo · temperature unknown",icon:"thermometer.medium",tint:.orange)
                MetricCard(title:"Power source",value:m.power,sub:"IOKit · wattage unknown",icon:"battery.75percent",tint:.green)
                MetricCard(title:"Root disk used",value:pct(m.disk),sub:"Guard or native filesystem capacity · no scan",icon:"internaldrive",tint:.blue)
            }
            VStack(alignment:.leading,spacing:10){Text("Observed engine transitions").font(.headline);if model.events.isEmpty{Text("Waiting for first readback").foregroundStyle(.secondary)};ForEach(Array(model.events.enumerated()),id:\.offset){_,e in Text(e).font(.caption).monospacedDigit().foregroundStyle(.secondary)}}.frame(maxWidth:.infinity,alignment:.leading).padding(16).background(.thinMaterial,in:RoundedRectangle(cornerRadius:14))
            VStack(alignment:.leading,spacing:5){Text("Source & freshness").font(.headline);Text("Guard owner sample: "+(m.ownerAt.map{$0.formatted(date:.abbreviated,time:.standard)} ?? "UNKNOWN")+" · 60s stale cutoff");Text("Local hardware sample: "+m.observed.formatted(date:.omitted,time:.standard));Text("Last existing full E2E receipt: "+m.oldGuardReceipt);Text("Read-only advisory. Automatic cutoff is disabled here; original manual/automatic Panic settings remain in the untouched legacy app.")}.font(.caption).foregroundStyle(.secondary)
        }.padding(24).frame(maxWidth:1250).frame(maxWidth:.infinity)}
        .background(Color(nsColor:.windowBackgroundColor)).frame(minWidth:730,minHeight:620)
        .onAppear{model.refresh(force:true)}
        .onReceive(timer){_ in model.refresh()}
    }
    func engine(_ title:String,icon:String,label:String,detail:String,extra:String)->some View{
        VStack(alignment:.leading,spacing:7){Label(title,systemImage:icon).font(.headline);Text(label).font(.caption.weight(.bold)).foregroundStyle(label=="UNKNOWN" ? Color.secondary:Color.blue);Text(detail).font(.headline).lineLimit(2);Text(extra).font(.caption).foregroundStyle(.secondary)}.padding(15).frame(maxWidth:.infinity,minHeight:110,alignment:.leading).background(.thinMaterial,in:RoundedRectangle(cornerRadius:14)).overlay(RoundedRectangle(cornerRadius:14).strokeBorder(Color.secondary.opacity(0.13)))
    }
}
struct MacHealthHardwareApp:App {
    var body:some Scene {WindowGroup("Mac Health Guard · Hardware 4.2.1"){HardwareDashboard()}.defaultSize(width:1080,height:900)}
}

@main struct HardwareEntry {
    @MainActor static func main() async {
        if CommandLine.arguments.contains("--self-test") {
            precondition(Probe.classify(mlxPID:1,mlxRSS:1,mlxEndpoint:true,ollamaModels:["fixture"])=="OVERLAP · TWO ENGINES")
            precondition(Probe.classify(mlxPID:1,mlxRSS:1,mlxEndpoint:true,ollamaModels:[])=="ONE ENGINE OBSERVED")
            precondition(Probe.classify(mlxPID:1,mlxRSS:1,mlxEndpoint:true,ollamaModels:nil)=="UNKNOWN")
            precondition(Probe.classify(mlxPID:nil,mlxRSS:nil,mlxEndpoint:true,ollamaModels:[])=="UNKNOWN")
            precondition(Probe.classify(mlxPID:nil,mlxRSS:nil,mlxEndpoint:false,ollamaModels:["fixture"])=="OLLAMA RESIDENT · MLX UNKNOWN")
            precondition(Probe.basename("/private/path/qwen-fixture")=="qwen-fixture")
            precondition(Probe.basename("unexpected value")==nil)
            precondition(Probe.number(true)==nil && Probe.number(-1)==nil && Probe.number(101,max:100)==nil)
            let receipt=Probe.safeReceipt(Metrics())
            precondition(receipt["readOnly"] as? Bool==true && receipt["autoClosingEnabled"] as? Bool==false)
            print("9 hardware policy fixture checks passed; no process or provider calls")
            return
        }
        if CommandLine.arguments.contains("--readback") {
            let sample=await Task.detached(priority:.utility){await Probe.sample()}.value
            if let d=try? JSONSerialization.data(withJSONObject:Probe.safeReceipt(sample),options:[.sortedKeys,.prettyPrinted]),let text=String(data:d,encoding:.utf8){print(text)}
            return
        }
        MacHealthHardwareApp.main()
    }
}
