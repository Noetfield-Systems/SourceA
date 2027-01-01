"""D3 Dependency Graph — deterministic graph + impact validation."""
from pre_llm.dependency_graph.graph import (
    build_dependency_graph, packet_dependencies, simulate_impact,
    validate_dependency_graph)

__all__ = ["build_dependency_graph", "packet_dependencies",
           "simulate_impact", "validate_dependency_graph"]
