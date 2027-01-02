import SwiftUI
import Combine
import AppKit
import Foundation
import IOKit
import IOKit.ps
import Darwin

// Hardware view of existing Mac Health Guard, not a new service or controller.
// No screenshots, model inference, launch/kill, alerts, log scans or permissions.
struct ProcessFamily:Identifiable {var id:String;var count:Int;var rssGiB:Double}
struct VMReadback {var used:Double;var reclaimable:Double;var wired:Double;var compressorPhysical:Double;var compressorLogical:Double;var fileBacked:Double;var anonymous:Double}
struct GPUReadback {var utilization:Double?;var allocated:Double?;var inUse:Double?}
// Metadata-only consumer of the existing LOCAL-SYSTEMS Hermes observer. The
// SQLite admission state, device pressure and actual inference state are
// independent evidence planes; never infer one from the other.
struct HermesAdmission:Identifiable {
    let id:String;let name:String;let profile:String;let source:String;let model:String?;let effort:String?
    let tools:Int?;let input:Int?;let output:Int?;let lastAt:Date?
}
struct HermesInference {
    let observedAt:Date;let runtime:String?;let residentModel:String?;let residentCount:Int?;let processingSlots:Int?
    let configuredSlots:Int?;let queuedRequests:Int?;let outputTokensPerSecond:Double?;let promptTokensPerSecond:Double?
}
struct HermesReadback {
    let observedAt:Date;let profiles:Int;let partial:Bool;let active:[HermesAdmission]
    let inference:HermesInference?
}
final class NoHardwareRedirect:NSObject,URLSessionTaskDelegate {
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,newRequest request:URLRequest,completionHandler:@escaping(URLRequest?)->Void){completionHandler(nil)}
}
struct Metrics {
    var observed = Date()
    var ownerAt: Date?; var cpuSource="UNKNOWN"; var memorySource="UNKNOWN"; var cpu: Double?; var ramUsed: Double?; var ramFree: Double?; var pressure: String?
    var gpu: Double?; var gpuAllocated:Double?;var gpuInUse:Double?;var vm:VMReadback?;var families:[ProcessFamily]?;var swap: Double?; var disk: Double?; var thermal = "UNKNOWN"; var power = "UNKNOWN"
    var model = "UNKNOWN"; var chip = "UNKNOWN"; var memory: Double?; var cores: Int?
    var mlxOwnerPID: Int?; var mlxPID: Int?; var mlxRSS: Double?; var mlxModel: String?; var mlxEndpoint = false
    var ollamaModels: [String]?;var ollamaOwnerPID:Int?;var ollamaSize:Double?;var ollamaGPUSize:Double?;var ollamaContext:Int?;var mlxListener:Bool?;var engineStatus = "UNKNOWN"
    var oldGuardReceipt = "UNKNOWN"
    var hermes:HermesReadback?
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
        config.connectionProxyDictionary=[:];config.httpCookieStorage=nil;config.urlCredentialStorage=nil;config.httpShouldSetCookies=false
        let session=URLSession(configuration:config,delegate:NoHardwareRedirect(),delegateQueue:nil); defer{session.finishTasksAndInvalidate()}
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
    static func vmReadback()->VMReadback? {
        var v=vm_statistics64();var count=mach_msg_type_number_t(MemoryLayout<vm_statistics64>.size/MemoryLayout<integer_t>.size)
        let result=withUnsafeMutablePointer(to:&v){ptr in ptr.withMemoryRebound(to:integer_t.self,capacity:Int(count)){host_statistics64(mach_host_self(),HOST_VM_INFO64,$0,&count)}}
        var size:vm_size_t=0;guard result==KERN_SUCCESS,host_page_size(mach_host_self(),&size)==KERN_SUCCESS else{return nil}
        let factor=Double(size)/1_073_741_824
        let used=Double(v.active_count)+Double(v.wire_count)+Double(v.compressor_page_count)
        let free=Double(v.free_count)+Double(v.inactive_count)
        return VMReadback(used:used*factor,reclaimable:free*factor,wired:Double(v.wire_count)*factor,compressorPhysical:Double(v.compressor_page_count)*factor,compressorLogical:Double(v.total_uncompressed_pages_in_compressor)*factor,fileBacked:Double(v.external_page_count)*factor,anonymous:Double(v.internal_page_count)*factor)
    }
    static func memoryHeadroom()->String? {
        guard let text=command("/usr/bin/memory_pressure",["-Q"]),let regex=try? NSRegularExpression(pattern:#"System-wide memory free percentage: (\d+)%"#),let found=regex.firstMatch(in:text,range:NSRange(text.startIndex...,in:text)),let match=Range(found.range(at:1),in:text) else{return nil}
        return "HEADROOM "+text[match]+"%"
    }
    static func gpuReadback()->GPUReadback? {
        var it:io_iterator_t=0;guard IOServiceGetMatchingServices(kIOMainPortDefault,IOServiceMatching("IOAccelerator"),&it)==KERN_SUCCESS else{return nil};defer{IOObjectRelease(it)}
        var samples:[GPUReadback]=[]
        while true {let dev=IOIteratorNext(it);if dev==0{break};defer{IOObjectRelease(dev)}
            if let raw=IORegistryEntryCreateCFProperty(dev,"PerformanceStatistics" as CFString,kCFAllocatorDefault,0)?.takeRetainedValue() as? [String:Any] {
                samples.append(GPUReadback(utilization:number(raw["Device Utilization %"],max:100),allocated:number(raw["Alloc system memory"]).map{$0/1_073_741_824},inUse:number(raw["In use system memory"]).map{$0/1_073_741_824}))
            }
        }
        return samples.count==1 ? samples[0] : nil
    }
    static func processFamilyReadback()->[ProcessFamily]?{
        // One bounded foreground process metadata read. No args, window names,
        // environments or file contents. This is supplementary to Guard pulse.
        let proc=Process(),pipe=Pipe()
        proc.executableURL=URL(fileURLWithPath:"/bin/ps");proc.arguments=["-axo","pid=,ppid=,rss=,comm="]
        proc.standardOutput=pipe;proc.standardError=FileHandle.nullDevice
        let timer=DispatchWorkItem{if proc.isRunning{proc.terminate()}}
        do{try proc.run();DispatchQueue.global().asyncAfter(deadline:.now()+2,execute:timer)
            var data=Data()
            while let chunk=try pipe.fileHandleForReading.read(upToCount:4096),!chunk.isEmpty {
                guard data.count+chunk.count<=262144 else{if proc.isRunning{proc.terminate()};timer.cancel();return nil};data.append(chunk)
            }
            proc.waitUntilExit();timer.cancel()
            guard proc.terminationStatus==0,let text=String(data:data,encoding:.utf8) else{return nil};return parseFamilies(text)
        }catch{timer.cancel();if proc.isRunning{proc.terminate()};return nil}
    }
    static func parseFamilies(_ text:String)->[ProcessFamily]? {
        struct Row {let pid:Int;let parent:Int;let rss:Double;let executable:String}
        var rows:[Int:Row]=[:]
        for line in text.split(separator:"\n"){
            let fields=line.split(maxSplits:3,whereSeparator: \.isWhitespace)
            guard fields.count==4,let pid=Int(fields[0]),let pp=Int(fields[1]),let rss=Double(fields[2]),pid>0,rss>=0,rss.isFinite,rows[pid]==nil else{return nil}
            rows[pid]=Row(pid:pid,parent:pp,rss:rss/1_048_576,executable:String(fields[3]).lowercased())
        }
        guard !rows.isEmpty else{return nil}
        func family(_ path:String)->String? {
            if path.contains("ollama"){return "Ollama"}
            if path.contains("mlx"){return "MLX"}
            if path.contains("chrome")||path.contains("chromium"){return "Chrome"}
            if path.contains("chatgpt")||path.contains("codex")||path.contains("openai"){return "ChatGPT / Codex"}
            if path.contains("safari")||path.contains("webkit"){return "Safari / WebKit"}
            if path.contains("muse")||path.contains("com.meta.endo")||path.contains("/dot.app"){return "Muse / Dot"}
            if path.contains("windowserver"){return "WindowServer"}
            if path.contains("python")||path.contains("hermes")||path.contains("operator"){return "Python / Hermes / Operator"}
            return nil
        }
        var groups:[String:(Int,Double)]=[:]
        for row in rows.values{
            var name=family(row.executable),parent=row.parent,seen=Set<Int>()
            for _ in 0..<6 where name==nil && parent>1 {
                guard seen.insert(parent).inserted,let previous=rows[parent] else{break}
                name=family(previous.executable);parent=previous.parent
            }
            let key=name ?? "Other",prior=groups[key] ?? (0,0)
            groups[key]=(prior.0+1,prior.1+row.rss)
        }
        return groups.map{ProcessFamily(id:$0.key,count:$0.value.0,rssGiB:$0.value.1)}.sorted{$0.rssGiB>$1.rssGiB}
    }
    static func residentGuardOwner(engine:String)->Int? {
        let url=home.appendingPathComponent("Library/Application Support/SinaOperator/resident-model.lock")
        var s=stat();guard lstat(url.deletingLastPathComponent().path,&s)==0,(s.st_mode&S_IFMT)==S_IFDIR,s.st_uid==getuid(),s.st_mode&0o077==0 else{return nil}
        let fd=open(url.path,O_RDONLY|O_NOFOLLOW);guard fd>=0 else{return nil};defer{close(fd)}
        guard fstat(fd,&s)==0,(s.st_mode&S_IFMT)==S_IFREG,s.st_uid==getuid(),s.st_mode&0o077==0 else{return nil}
        if flock(fd,LOCK_SH|LOCK_NB)==0{flock(fd,LOCK_UN);return nil};guard errno==EWOULDBLOCK else{return nil}
        var buf=[UInt8](repeating:0,count:4097);let n=read(fd,&buf,buf.count)
        guard n>0,n<=4096,let q=json(Data(buf.prefix(n))),q["schema"] as? String=="noetfield.local-resident-lease.v1",q["authority"] as? String=="HOST_LEASE_ONLY",q["engine"] as? String==engine,let pid=q["pid"] as? Int,pid>1 else{return nil}
        return pid
    }
    static func localMLXListener()->Bool? {
        let fd=socket(AF_INET,SOCK_STREAM,0);guard fd>=0 else{return nil};defer{close(fd)}
        guard fcntl(fd,F_SETFL,O_NONBLOCK)>=0 else{return nil}
        var address=sockaddr_in();address.sin_len=UInt8(MemoryLayout<sockaddr_in>.size);address.sin_family=sa_family_t(AF_INET);address.sin_port=UInt16(8080).bigEndian;address.sin_addr=in_addr(s_addr:inet_addr("127.0.0.1"))
        let result=withUnsafePointer(to:&address){$0.withMemoryRebound(to:sockaddr.self,capacity:1){Darwin.connect(fd,$0,socklen_t(MemoryLayout<sockaddr_in>.size))}}
        if result==0{return true};if errno==ECONNREFUSED{return false};guard errno==EINPROGRESS else{return nil}
        var p=pollfd(fd:fd,events:Int16(POLLOUT),revents:0)
        guard poll(&p,1,300)>0 else{return nil};var error:Int32=0;var len=socklen_t(MemoryLayout<Int32>.size)
        guard getsockopt(fd,SOL_SOCKET,SO_ERROR,&error,&len)==0 else{return nil}
        return error==0 ? true : error==ECONNREFUSED ? false:nil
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
    static func classify(mlxPID:Int?,mlxRSS:Double?,mlxEndpoint:Bool,ollamaModels:[String]?,mlxListener:Bool?=nil)->String {
        if mlxPID != nil && mlxRSS != nil && mlxEndpoint,let models=ollamaModels {
            return models.isEmpty ? "MLX PROCESS + ENDPOINT OBSERVED · RESIDENCY UNKNOWN" : "POSSIBLE OVERLAP · OLLAMA RESIDENT + MLX ENDPOINT"
        }
        if let models=ollamaModels,!models.isEmpty {if mlxListener==true{return "POSSIBLE OVERLAP · PORT 8080 LISTENING"};if mlxListener==false{return "OLLAMA RESIDENT · MLX LISTENER ABSENT"};if mlxPID==nil && !mlxEndpoint{return "OLLAMA RESIDENT · MLX UNKNOWN"}}
        return "UNKNOWN"
    }
    static func boundedInt(_ x:Any?,max:Int=1_000_000_000)->Int? {
        guard let n=number(x,max:Double(max)),n.rounded(.towardZero)==n else{return nil}; return Int(n)
    }
    static func safeLabel(_ x:Any?,max:Int=120)->String? {
        guard let s=x as? String,!s.isEmpty,s.count<=max,s.range(of:#"^[A-Za-z0-9 _./:();–—+→\-]+$"#,options:.regularExpression) != nil else{return nil};return s
    }
    static func fresh(_ at:Date,now:Date=Date(),maxAge:Double=45)->Bool {
        let age=now.timeIntervalSince(at);return age >= -3 && age <= maxAge
    }
    static func parseHermes(_ raw:[String:Any],now:Date=Date())->HermesReadback? {
        guard raw["source"] as? String=="canonical existing Hermes SQLite telemetry; no transcript",
              let stamp=time(raw["observed_at"]),fresh(stamp,now:now),
              let profiles=raw["profiles"] as? [[String:Any]],profiles.count<=64,
              let sessions=raw["sessions"] as? [[String:Any]],sessions.count<=3000 else{return nil}
        let partial=profiles.contains{ $0["read_status"] as? String=="unavailable" }
        var active:[HermesAdmission]=[];var seen=Set<String>()
        for row in sessions where row["status"] as? String=="started" {
            guard let sid=safeLabel(row["id"],max:128),seen.insert(sid).inserted,
                  let profile=safeLabel(row["profile"],max:80),let source=safeLabel(row["source"],max:32) else{return nil}
            active.append(HermesAdmission(id:sid,name:safeLabel(row["name"]) ?? "Native session",
                profile:profile,source:source,model:safeLabel(row["model"]),effort:safeLabel(row["effort"],max:40),
                tools:boundedInt(row["tools"]),input:boundedInt(row["input_tokens"]),
                output:boundedInt(row["output_tokens"]),lastAt:time(row["last_at"])))
        }
        var physical:HermesInference?
        if let i=raw["inference"] as? [String:Any],i["status"] as? String=="OBSERVED",let at=time(i["observed_at"]),fresh(at,now:now,maxAge:30) {
            let processing=boundedInt(i["processing_slots"],max:4096)
            let configured=boundedInt(i["configured_slots"],max:4096)
            // Reject inconsistent source counts rather than clipping.
            if processing==nil || configured==nil || processing!<=configured! {
                physical=HermesInference(observedAt:at,runtime:safeLabel(i["runtime"]),residentModel:safeLabel(i["resident_model"]),residentCount:boundedInt(i["resident_count"],max:4096),
                    processingSlots:processing,configuredSlots:configured,queuedRequests:boundedInt(i["queued_requests"],max:1_000_000),
                    outputTokensPerSecond:number(i["aggregate_generated_tokens_per_wall_second"],max:1_000_000),promptTokensPerSecond:number(i["prompt_tokens_per_second_reported"],max:1_000_000))
            }
        }
        return HermesReadback(observedAt:stamp,profiles:profiles.count,partial:partial,active:active.sorted{$0.id<$1.id},inference:physical)
    }
    static func outputRate(previous:HermesReadback?,current:HermesReadback?,id:String)->Double? {
        guard let p=previous,let c=current,let a=p.active.first(where:{$0.id==id}),let b=c.active.first(where:{$0.id==id}),
              a.model != nil,a.model==b.model,let old=a.output,let new=b.output,new>=old else{return nil}
        let elapsed=c.observedAt.timeIntervalSince(p.observedAt);guard (1...90).contains(elapsed) else{return nil}
        return Double(new-old)/elapsed
    }
    static func swapRate(previous:Metrics?,current:Metrics)->Double? {
        guard let p=previous,let old=p.swap,let new=current.swap else{return nil}
        let elapsed=current.observed.timeIntervalSince(p.observed);guard (1...90).contains(elapsed) else{return nil}
        return (new-old)*60/elapsed // GiB/min, negative means swap footprint shrank
    }
    static func safeReceipt(_ m:Metrics)->[String:Any] {
        var receipt:[String:Any]=["schema":"mac-health.hardware-readback.v4.4.1","observedAt":iso.string(from:m.observed),"guardSampleAt":m.ownerAt.map{iso.string(from:$0)} as Any? ?? NSNull(),"chip":m.chip,"machine":m.model,"memoryGiB":m.memory as Any? ?? NSNull(),"cpuSource":m.cpuSource,"memorySource":m.memorySource,"cpuBusyPct":m.cpu as Any? ?? NSNull(),"gpuDevicePct":m.gpu as Any? ?? NSNull(),"gpuAllocatedGiB":m.gpuAllocated as Any? ?? NSNull(),"gpuInUseGiB":m.gpuInUse as Any? ?? NSNull(),"families":m.families.map{$0.map{["family":$0.id,"count":$0.count,"rssGiB":$0.rssGiB] as [String:Any]}} as Any? ?? NSNull(),"memoryUsedGiB":m.ramUsed as Any? ?? NSNull(),"memoryFreeGiB":m.ramFree as Any? ?? NSNull(),"memoryPressure":m.pressure as Any? ?? NSNull(),"swapUsedGiB":m.swap as Any? ?? NSNull(),"thermal":m.thermal,"power":m.power,"mlxOwnerPID":m.mlxOwnerPID as Any? ?? NSNull(),"mlxPID":m.mlxPID as Any? ?? NSNull(),"mlxRSSGiB":m.mlxRSS as Any? ?? NSNull(),"mlxModel":m.mlxModel as Any? ?? NSNull(),"ollamaResidentModels":m.ollamaModels as Any? ?? NSNull(),"engineStatus":m.engineStatus,"oldGuardE2E":m.oldGuardReceipt,"readOnly":true,"autoClosingEnabled":false]
        receipt["rssOverlapsUnifiedAllocations"]=true
        receipt["actualTemperature"]="UNKNOWN"
        receipt["actualPowerWatts"]="UNKNOWN"
        receipt["ollamaOwnerPID"]=m.ollamaOwnerPID as Any? ?? NSNull()
        receipt["ollamaSizeGiB"]=m.ollamaSize as Any? ?? NSNull()
        receipt["ollamaGPUSizeGiB"]=m.ollamaGPUSize as Any? ?? NSNull()
        receipt["ollamaContext"]=m.ollamaContext as Any? ?? NSNull()
        receipt["mlxListener"]=m.mlxListener as Any? ?? NSNull()
        receipt["mlxEndpointIsNotResidencyProof"]=true
        receipt["rootDiskUsedPct"]=m.disk as Any? ?? NSNull()
        if let h=m.hermes {
            var ai:[String:Any]=["source":"LOCAL-SYSTEMS Hermes observer /api/live",
                "observedAt":iso.string(from:h.observedAt),"activeNativeAdmissions":h.active.count,
                "profilesObserved":h.profiles,"partialProfileRead":h.partial,
                "runtimeEvidenceIsSeparate":true,"sessionOutputCountersAreNotInstantaneousRate":true]
            ai["sessionCounters"]=h.active.map{ a in
                ["sessionShortID":String(a.id.prefix(22)),"name":a.name,"profile":a.profile,"source":a.source,
                    "model":a.model as Any? ?? NSNull(),"effort":a.effort as Any? ?? NSNull(),
                    "tools":a.tools as Any? ?? NSNull(),"inputTokens":a.input as Any? ?? NSNull(),
                    "outputTokens":a.output as Any? ?? NSNull(),"lastActivityAt":a.lastAt.map{iso.string(from:$0)} as Any? ?? NSNull()] as [String:Any]
            }
            if let i=h.inference {
                ai["inference"]=["observedAt":iso.string(from:i.observedAt),"runtime":i.runtime as Any? ?? NSNull(),
                    "residentModel":i.residentModel as Any? ?? NSNull(),"residentCount":i.residentCount as Any? ?? NSNull(),"processingSlots":i.processingSlots as Any? ?? NSNull(),
                    "configuredSlots":i.configuredSlots as Any? ?? NSNull(),"queuedRequests":i.queuedRequests as Any? ?? NSNull(),
                    "outputTokensPerSecond":i.outputTokensPerSecond as Any? ?? NSNull(),"promptTokensPerSecond":i.promptTokensPerSecond as Any? ?? NSNull()] as [String:Any]
            } else {ai["inference"]=NSNull()}
            receipt["hermes"]=ai
        } else {receipt["hermes"]=NSNull()}
        if let vm=m.vm {
            receipt["vm"]=["usedGiB":vm.used,"reclaimableGiB":vm.reclaimable,"wiredGiB":vm.wired,"compressorPhysicalGiB":vm.compressorPhysical,"compressorLogicalGiB":vm.compressorLogical,"fileBackedGiB":vm.fileBacked,"anonymousGiB":vm.anonymous]
        } else {receipt["vm"]=NSNull()}
        return receipt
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
        m.vm=vmReadback()
        if m.ramUsed==nil || m.ramFree==nil {if let vm=m.vm{m.ramUsed=vm.used;m.ramFree=vm.reclaimable;m.memorySource="Mach · active+wired+compressor estimate"}}
        if m.pressure==nil {m.pressure=memoryHeadroom()}
        if m.disk==nil,let fs=try? FileManager.default.attributesOfFileSystem(forPath:"/"),let total=number(fs[.systemSize]),let free=number(fs[.systemFreeSize]),total>0,free<=total{m.disk=(total-free)/total*100}
        if let receipt=file(guardReceipt),let at=time(receipt["at"]),let ok=receipt["overall_ok"] as? Bool{
            m.oldGuardReceipt=(ok ? "PASS":"NOT PASSED")+" · "+iso.string(from:at)
        }
        let gpu=gpuReadback();m.gpu=gpu?.utilization;m.gpuAllocated=gpu?.allocated;m.gpuInUse=gpu?.inUse;m.swap=swapUsed();m.power=powerSource();m.families=processFamilyReadback()
        switch p.thermalState{case .nominal:m.thermal="NOMINAL";case .fair:m.thermal="FAIR";case .serious:m.thermal="SERIOUS";case .critical:m.thermal="CRITICAL";@unknown default:m.thermal="UNKNOWN"}
        m.mlxListener=localMLXListener();m.ollamaOwnerPID=residentGuardOwner(engine:"ollama");m.mlxOwnerPID=mlxOwnerPID()
        m.mlxPID=mlxListenerPID(owner:m.mlxOwnerPID)
        if let pid=m.mlxPID {m.mlxRSS=rss(pid)}
        async let mlx=get("http://127.0.0.1:8080/v1/models")
        async let ollama=get("http://127.0.0.1:11434/api/ps")
        async let hermes=get("http://127.0.0.1:18645/api/live")
        if let result=await mlx,let rows=result["data"] as? [[String:Any]],rows.count==1,let id=rows.first?["id"] as? String,let name=basename(id){m.mlxEndpoint=true;m.mlxModel=name}
        if let response=await ollama,let rows=response["models"] as? [[String:Any]] {
            let names=rows.compactMap{row in ((row["name"] ?? row["model"]) as? String).flatMap(basename)}
            if names.count==rows.count{m.ollamaModels=names
                if rows.count==1,let row=rows.first {m.ollamaSize=number(row["size"]).map{$0/1_073_741_824};m.ollamaGPUSize=number(row["size_vram"]).map{$0/1_073_741_824};m.ollamaContext=row["context_length"] as? Int}
            }
        }
        if let observed=await hermes {m.hermes=parseHermes(observed)}
        m.engineStatus=classify(mlxPID:m.mlxPID,mlxRSS:m.mlxRSS,mlxEndpoint:m.mlxEndpoint,ollamaModels:m.ollamaModels,mlxListener:m.mlxListener)
        if let h=m.hermes,let i=h.inference,i.residentModel != nil {
            if m.ollamaModels?.isEmpty==false {
                m.engineStatus="OVERLAP · HERMES + OLLAMA RESIDENT"
            } else if m.mlxListener==true {
                m.engineStatus="HERMES RESIDENT · MLX ENDPOINT PRESENT, RESIDENCY UNKNOWN"
            } else if m.ollamaModels?.isEmpty==true && m.mlxListener==false {
                m.engineStatus="HERMES RESIDENT · OLLAMA UNLOADED · MLX LISTENER ABSENT"
            } else {m.engineStatus="HERMES RESIDENT · OTHER ENGINE STATUS INCOMPLETE"}
        }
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
            let key="\(next.mlxPID.map(String.init) ?? "?")|\(next.mlxModel ?? "?")|\(next.ollamaModels?.joined(separator:",") ?? "?")|\(next.hermes?.inference?.residentModel ?? "?")"
            if identity != key {events.insert(next.observed.formatted(date:.omitted,time:.standard)+" · "+next.engineStatus+" · "+(next.mlxModel ?? "MLX unknown")+" · Ollama "+(next.ollamaModels.map{$0.isEmpty ? "unloaded":$0.joined(separator:", ")} ?? "unknown"),at:0);events=Array(events.prefix(12));identity=key}
            sample=next;history.append(next);
            // One replace-only, private launch proof. No background telemetry store.
            if history.count==1 {
                let folder=Probe.home.appendingPathComponent("Library/Application Support/MacHealthHardwareV441",isDirectory:true)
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
    func gb(_ v:Double?)->String{v.map{String(format:"%.1f GiB",$0)} ?? "UNKNOWN"}
    func count(_ n:Int?)->String{n.map(String.init) ?? "UNKNOWN"}
    func rate(_ v:Double?)->String{v.map{String(format:"%.1f tok/s",$0)} ?? "UNKNOWN"}
    var prior:Metrics?{model.history.count>=2 ? model.history[model.history.count-2]:nil}
    var swapTrend:String{Probe.swapRate(previous:prior,current:m).map{String(format:"%+.2f GiB/min",$0)} ?? "Trend awaiting next sample"}
    var hermesRate:String {
        guard let h=m.hermes,!h.active.isEmpty else{return "UNKNOWN"}
        let rates=h.active.compactMap{Probe.outputRate(previous:prior?.hermes,current:h,id:$0.id)}
        guard !rates.isEmpty else{return "UNKNOWN"}
        return String(format:"%.1f tok/s · %d/%d counters",rates.reduce(0,+),rates.count,h.active.count)
    }
    var overlap:Bool{m.engineStatus.contains("OVERLAP")}
    var body:some View {
        ScrollView{VStack(alignment:.leading,spacing:20){
            HStack(alignment:.top){VStack(alignment:.leading,spacing:5){Label("MAC HEALTH GUARD  /  HARDWARE 4.4.1",systemImage:"waveform.path.ecg").font(.caption.weight(.bold)).foregroundStyle(.blue);Text("Machine overview").font(.system(size:33,weight:.bold,design:.rounded));Text("\(m.chip) · \(m.model) · \(gb(m.memory)) unified memory").foregroundStyle(.secondary)}
                Spacer();VStack(alignment:.trailing){Button{model.refresh(force:true)}label:{Label(model.loading ? "Refreshing":"Refresh",systemImage:"arrow.clockwise")}.disabled(model.loading);Text("Local, read-only · quiet").font(.caption).foregroundStyle(.secondary)}}
            HStack{Image(systemName:overlap ? "exclamationmark.triangle.fill":"shield.lefthalf.filled");Text(m.engineStatus).fontWeight(.semibold);Spacer();Text(overlap ? "Overlap signal; no automatic action":"Foreground readback only").font(.caption)}.padding(13).background((overlap ? Color.orange:Color.blue).opacity(0.14),in:RoundedRectangle(cornerRadius:11))
            LazyVGrid(columns:[GridItem(.adaptive(minimum:190),spacing:12)],spacing:12){
                MetricCard(title:"CPU utilization",value:pct(m.cpu),sub:m.cpuSource,icon:"cpu",tint:.blue,history:model.history.map{$0.cpu})
                MetricCard(title:"GPU utilization",value:pct(m.gpu),sub:"IOAccelerator · device utilization",icon:"sparkle",tint:.purple,history:model.history.map{$0.gpu})
                MetricCard(title:"Unified memory used",value:gb(m.ramUsed),sub:m.memorySource+" · free/reclaimable "+gb(m.ramFree),icon:"memorychip",tint:.teal,history:model.history.map{$0.ramUsed},ceiling:m.memory ?? 48)
                MetricCard(title:"Swap used",value:gb(m.swap),sub:"Darwin vm.swapusage · "+swapTrend,icon:"arrow.up.arrow.down",tint:.orange,history:model.history.map{$0.swap},ceiling:max(1,model.history.compactMap{$0.swap}.max() ?? 1))
            }
            VStack(alignment:.leading,spacing:12){
                HStack{VStack(alignment:.leading,spacing:4){Text("Local AI workloads").font(.title2.weight(.semibold));Text("Native session admissions and physical inference are independently observed.").font(.caption).foregroundStyle(.secondary)};Spacer();Link("Live Hermes monitor",destination:URL(string:"http://127.0.0.1:18645/")!)}
                if let h=m.hermes {
                    Label(h.partial ? "PARTIAL PROFILE READ · observed counts only":"SESSION READBACK · fresh",systemImage:h.partial ? "exclamationmark.triangle":"checkmark.circle").font(.caption.weight(.semibold)).foregroundStyle(h.partial ? Color.orange:Color.green)
                    LazyVGrid(columns:[GridItem(.adaptive(minimum:165),spacing:12)],spacing:12){
                        MetricCard(title:"Native active admissions",value:String(h.active.count),sub:"\(h.profiles) profiles observed · not physical slots",icon:"person.2",tint:.blue)
                        MetricCard(title:"Processing slots",value:count(h.inference?.processingSlots),sub:"Configured "+count(h.inference?.configuredSlots)+" · queued "+count(h.inference?.queuedRequests),icon:"cpu.fill",tint:.purple)
                        MetricCard(title:"Engine output",value:rate(h.inference?.outputTokensPerSecond),sub:"Aggregate generated tokens / wall second",icon:"speedometer",tint:.teal)
                        MetricCard(title:"Engine prefill",value:rate(h.inference?.promptTokensPerSecond),sub:"Prompt rate reported by native runtime",icon:"text.append",tint:.teal)
                    }
                    HStack{VStack(alignment:.leading,spacing:4){Text("Resident model / runtime").font(.caption).foregroundStyle(.secondary);Text(h.inference?.residentModel ?? "Residency UNKNOWN").font(.headline);Text((h.inference?.runtime ?? "Physical runtime UNKNOWN")+" · "+count(h.inference?.residentCount)+" resident").font(.caption).foregroundStyle(.secondary)};Spacer();VStack(alignment:.trailing,spacing:4){Text("Session output counters").font(.caption).foregroundStyle(.secondary);Text(hermesRate).font(.headline.monospacedDigit());Text("Observed interval rate · not engine decode").font(.caption).foregroundStyle(.secondary)}}
                    if h.active.isEmpty {Text("No active native admission observed").foregroundStyle(.secondary)}
                    ForEach(h.active){a in
                        VStack(alignment:.leading,spacing:6){
                            HStack{Text(a.name).font(.headline);Spacer();Text(a.effort ?? "Effort UNKNOWN").font(.caption).foregroundStyle(.secondary)}
                            Text("\(a.profile) · \(a.source) · \(String(a.id.prefix(22)))… · \(a.model ?? "Model UNKNOWN")").font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            HStack(spacing:15){Text(count(a.tools)+" tools");Text(count(a.input)+" input");Text(count(a.output)+" output");Spacer();Text(rate(Probe.outputRate(previous:prior?.hermes,current:h,id:a.id))+" interval")}
                                .font(.caption.monospacedDigit())
                            Text("Last session activity: "+(a.lastAt.map{$0.formatted(date:.abbreviated,time:.standard)} ?? "UNKNOWN")).font(.caption2).foregroundStyle(.secondary)
                        }.padding(11).frame(maxWidth:.infinity,alignment:.leading).background(.thinMaterial,in:RoundedRectangle(cornerRadius:10))
                    }
                    Text("Session snapshot "+h.observedAt.formatted(date:.omitted,time:.standard)+" · physical inference "+(h.inference.map{$0.observedAt.formatted(date:.omitted,time:.standard)} ?? "UNKNOWN")).font(.caption).foregroundStyle(.secondary)
                } else {
                    Label("Hermes unavailable or stale · no session or slot claim",systemImage:"exclamationmark.circle").foregroundStyle(.orange)
                    Text("Hardware metrics remain available. The observer is read-only; no attempt is made to start or stop an engine.").font(.caption).foregroundStyle(.secondary)
                }
            }.padding(16).background(Color.blue.opacity(0.055),in:RoundedRectangle(cornerRadius:14))
            Text("Unified memory · actual contributors").font(.title2.weight(.semibold))
            LazyVGrid(columns:[GridItem(.adaptive(minimum:150),spacing:12)],spacing:12){
                MetricCard(title:"GPU allocated",value:gb(m.gpuAllocated),sub:"Whole device · shared unified memory",icon:"memorychip",tint:.purple)
                MetricCard(title:"GPU in use",value:gb(m.gpuInUse),sub:"Device report · overlaps process RSS",icon:"sparkle",tint:.purple)
                MetricCard(title:"Wired memory",value:gb(m.vm?.wired),sub:"Mach VM · wired pages",icon:"lock",tint:.teal)
                MetricCard(title:"Compressor physical",value:gb(m.vm?.compressorPhysical),sub:"Logical stored "+gb(m.vm?.compressorLogical),icon:"arrow.down.right.and.arrow.up.left",tint:.orange)
                MetricCard(title:"File-backed pages",value:gb(m.vm?.fileBacked),sub:"VM page accounting",icon:"doc",tint:.blue)
                MetricCard(title:"Anonymous pages",value:gb(m.vm?.anonymous),sub:"VM page accounting",icon:"square.stack",tint:.blue)
            }
            VStack(alignment:.leading,spacing:11){Text("Process families · RSS").font(.title2.weight(.semibold));Text("Passive process metadata only. RSS may include shared memory; do not add GPU allocation or groups to total physical memory.").font(.caption).foregroundStyle(.secondary)
                if let groups=m.families {let maximum=groups.map{ $0.rssGiB }.max() ?? 1;ForEach(groups){g in HStack{Text(g.id).font(.subheadline.weight(.semibold)).frame(width:182,alignment:.leading);GeometryReader{geo in Capsule().fill(Color.blue.opacity(0.55)).frame(width:geo.size.width*CGFloat(g.rssGiB/max(maximum,0.01)))}.frame(height:8);Text(gb(g.rssGiB)).font(.subheadline.monospacedDigit()).frame(width:91,alignment:.trailing);Text("\(g.count) proc").font(.caption.monospacedDigit()).foregroundStyle(.secondary).frame(width:75,alignment:.trailing)}}} else{Text("UNKNOWN · no bounded process snapshot")}
            }.padding(16).background(.thinMaterial,in:RoundedRectangle(cornerRadius:14))
            Text("Engine residency").font(.title2.weight(.semibold))
            HStack(alignment:.top,spacing:12){
                engine("MLX / Qwen",icon:"cpu",label:m.mlxEndpoint && m.mlxPID != nil && m.mlxRSS != nil ? "PROCESS + ENDPOINT OBSERVED":"UNKNOWN",detail:m.mlxModel ?? "Model endpoint unavailable",extra:"Model PID "+(m.mlxPID.map(String.init) ?? "UNKNOWN")+" · owner "+(m.mlxOwnerPID.map(String.init) ?? "UNKNOWN")+" · RSS "+gb(m.mlxRSS))
                engine("Ollama",icon:"bolt.circle",label:m.ollamaModels.map{$0.isEmpty ? "UNLOADED":"RESIDENT"} ?? "UNKNOWN",detail:m.ollamaModels.map{$0.isEmpty ? "No resident models":$0.joined(separator:", ")} ?? "Read-only status unavailable",extra:"Owner "+(m.ollamaOwnerPID.map(String.init) ?? "UNKNOWN")+" · reported size "+gb(m.ollamaSize)+" · GPU "+gb(m.ollamaGPUSize)+" · context "+(m.ollamaContext.map(String.init) ?? "UNKNOWN"))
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
    var body:some Scene {WindowGroup("Mac Health Guard · Hardware 4.4.1"){HardwareDashboard()}.defaultSize(width:1080,height:900)}
}

@main struct HardwareEntry {
    @MainActor static func main() async {
        if CommandLine.arguments.contains("--self-test") {
            precondition(Probe.classify(mlxPID:1,mlxRSS:1,mlxEndpoint:true,ollamaModels:["fixture"])=="POSSIBLE OVERLAP · OLLAMA RESIDENT + MLX ENDPOINT")
            precondition(Probe.classify(mlxPID:1,mlxRSS:1,mlxEndpoint:true,ollamaModels:[])=="MLX PROCESS + ENDPOINT OBSERVED · RESIDENCY UNKNOWN")
            precondition(Probe.classify(mlxPID:1,mlxRSS:1,mlxEndpoint:true,ollamaModels:nil)=="UNKNOWN")
            precondition(Probe.classify(mlxPID:nil,mlxRSS:nil,mlxEndpoint:true,ollamaModels:[])=="UNKNOWN")
            precondition(Probe.classify(mlxPID:nil,mlxRSS:nil,mlxEndpoint:false,ollamaModels:["fixture"])=="OLLAMA RESIDENT · MLX UNKNOWN")
            precondition(Probe.basename("/private/path/qwen-fixture")=="qwen-fixture")
            precondition(Probe.basename("unexpected value")==nil)
            precondition(Probe.number(true)==nil && Probe.number(-1)==nil && Probe.number(101,max:100)==nil)
            let groups=Probe.parseFamilies("1 0 0 launchd\n2 1 1048576 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n3 2 524288 /bin/other\n4 1 2097152 /usr/local/bin/ollama")!
            precondition(groups.first?.id=="Ollama" && groups.first?.rssGiB==2)
            precondition(groups.first{$0.id=="Chrome"}?.count==2 && groups.first{$0.id=="Chrome"}?.rssGiB==1.5)
            precondition(Probe.parseFamilies("invalid process row")==nil)
            precondition(Probe.classify(mlxPID:nil,mlxRSS:nil,mlxEndpoint:false,ollamaModels:["fixture"],mlxListener:false)=="OLLAMA RESIDENT · MLX LISTENER ABSENT")
            let now=Date(),stamp=Probe.frac.string(from:now)
            let data:[String:Any]=["observed_at":stamp,"source":"canonical existing Hermes SQLite telemetry; no transcript","profiles":[["name":"default","sessions":4]],
                "sessions":[["id":"local-fixture","name":"Mission Fixture","profile":"default","source":"gui","status":"started","model":"Qwen4-35B-A3B","output_tokens":60,"last_at":stamp,"tools":2],
                            ["id":"local-ended","profile":"default","source":"cli","status":"ended","output_tokens":999]],
                "inference":["observed_at":stamp,"status":"OBSERVED","runtime":"llama.cpp Metal","resident_model":"Qwen4-35B-A3B","processing_slots":4,"configured_slots":4,"queued_requests":0]]
            precondition(Probe.safeLabel("High wire; XHigh deferred",max:40)=="High wire; XHigh deferred")
            let h=Probe.parseHermes(data,now:now)!
            precondition(h.active.count==1 && h.inference?.processingSlots==4 && h.active.first?.output==60)
            var missing=data;missing.removeValue(forKey:"inference")
            precondition(Probe.parseHermes(missing,now:now)?.inference==nil)
            var stale=data;stale["observed_at"]=Probe.frac.string(from:now.addingTimeInterval(-60))
            precondition(Probe.parseHermes(stale,now:now)==nil)
            var staleEngine=data;staleEngine["inference"]=["observed_at":Probe.frac.string(from:now.addingTimeInterval(-40)),"status":"OBSERVED","processing_slots":4]
            precondition(Probe.parseHermes(staleEngine,now:now)?.inference==nil)
            var impossible=data;impossible["inference"]=["observed_at":stamp,"status":"OBSERVED","processing_slots":5,"configured_slots":4]
            precondition(Probe.parseHermes(impossible,now:now)?.inference==nil)
            var partial=data;partial["profiles"]=[["read_status":"unavailable"]]
            precondition(Probe.parseHermes(partial,now:now)?.partial==true)
            var later=data;later["observed_at"]=Probe.frac.string(from:now.addingTimeInterval(15))
            later["sessions"]=[["id":"local-fixture","name":"Mission Fixture","profile":"default","source":"gui","status":"started","model":"Qwen4-35B-A3B","output_tokens":90]]
            let h2=Probe.parseHermes(later,now:now.addingTimeInterval(15))!
            precondition(abs((Probe.outputRate(previous:h,current:h2,id:"local-fixture") ?? -1)-2)<0.01)
            precondition(Probe.outputRate(previous:h2,current:h,id:"local-fixture")==nil)
            var reset=later;reset["sessions"]=[["id":"local-fixture","profile":"default","source":"gui","status":"started","model":"Qwen4-35B-A3B","output_tokens":10]]
            precondition(Probe.outputRate(previous:h,current:Probe.parseHermes(reset,now:now.addingTimeInterval(15)),id:"local-fixture")==nil)
            var oldDevice=Metrics();oldDevice.swap=10;oldDevice.observed=now
            var newDevice=Metrics();newDevice.swap=11;newDevice.observed=now.addingTimeInterval(30)
            precondition(abs((Probe.swapRate(previous:oldDevice,current:newDevice) ?? -1)-2)<0.01)
            let receipt=Probe.safeReceipt(Metrics())
            precondition(receipt["readOnly"] as? Bool==true && receipt["autoClosingEnabled"] as? Bool==false && receipt["rssOverlapsUnifiedAllocations"] as? Bool==true)
            print("24 hardware and AI telemetry fixture checks passed; no process or provider calls")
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
