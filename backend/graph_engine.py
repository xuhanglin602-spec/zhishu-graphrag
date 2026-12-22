"""Real NetworkX knowledge graph engine: Personalized PageRank, Louvain communities, path finding & NER/RE."""

from __future__ import annotations

import logging
import re
import warnings
from typing import Any

import networkx as nx

with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    import jieba.posseg as pseg

from retrieval import jieba_tokenize

# Suppress jieba dict init chatter
logging.getLogger("jieba").setLevel(logging.ERROR)

RELATION_VERBS = [
    "触发", "路由至", "路由", "校验", "拦截", "调用", "写入", "依赖", "协同", "关联",
    "导致", "诱发", "更换", "上报", "排查", "隔离", "提升", "降级", "负责", "支撑",
    "包含", "核验", "阻断", "切换", "生成", "监控", "暴露", "聚合", "保护",
]


class TenantGraphEngine:
    """In-memory NetworkX DiGraph synchronized with SQLite graph_state for real graph algorithms."""

    def __init__(self, graph_dict: dict[str, Any]) -> None:
        self.graph_dict = graph_dict
        self.G = nx.DiGraph()
        self.centrality: dict[str, float] = {}
        self.rebuild(graph_dict)

    def rebuild(self, graph_dict: dict[str, Any]) -> None:
        self.graph_dict = graph_dict
        self.G = nx.DiGraph()
        for node in graph_dict.get("nodes", []):
            self.G.add_node(
                node["id"],
                type=node.get("type", "实体"),
                community=node.get("community", "默认社区"),
                summary=node.get("summary", ""),
                doc_ids=list(node.get("doc_ids", [])),
            )
        for edge in graph_dict.get("edges", []):
            src, tgt = edge["source"], edge["target"]
            if src in self.G and tgt in self.G:
                self.G.add_edge(
                    src,
                    tgt,
                    relation=edge.get("relation", "关联"),
                    weight=float(edge.get("weight", 0.9)),
                )
        if self.G.number_of_nodes() > 0:
            try:
                self.centrality = nx.pagerank(self.G.to_undirected(), alpha=0.85, weight="weight")
            except Exception:
                deg = nx.degree_centrality(self.G)
                self.centrality = {k: float(v) for k, v in deg.items()}
        else:
            self.centrality = {}

    def recall_subgraph(
        self,
        query: str,
        all_chunks: list[dict[str, Any]],
        seed_boost_entities: list[str] | None = None,
        top_entities: int = 8,
    ) -> tuple[dict[str, float], dict[str, Any]]:
        """Run entity linking + Personalized PageRank (PPR) + community summary ranking."""
        if self.G.number_of_nodes() == 0:
            return {}, {"nodes": [], "edges": [], "communities": []}

        q_lower = query.lower()
        q_tokens = set(jieba_tokenize(query))
        seed_weights: dict[str, float] = {}

        for nid, attrs in self.G.nodes(data=True):
            nid_lower = nid.lower()
            score = 0.0
            if nid_lower in q_lower:
                score += 2.2
            else:
                # Token overlap with entity label
                n_toks = set(jieba_tokenize(nid))
                if n_toks:
                    ov = len(q_tokens & n_toks) / len(n_toks)
                    if ov >= 0.45:
                        score += ov * 1.4
                # Summary overlap (lighter weight)
                s_toks = set(jieba_tokenize(attrs.get("summary", "")))
                if s_toks and q_tokens:
                    sov = len(q_tokens & s_toks) / max(1, len(q_tokens))
                    if sov >= 0.30:
                        score += sov * 0.65
            if score >= 0.35:
                seed_weights[nid] = score

        # Optional bridge from top lexical/vector hits if phrasing is indirect
        if not seed_weights and seed_boost_entities:
            for ent in seed_boost_entities:
                if ent in self.G:
                    seed_weights[ent] = 1.0

        if not seed_weights:
            return {}, {"nodes": [], "edges": [], "communities": []}

        # Normalize personalization vector and run REAL Personalized PageRank on undirected view
        UG = self.G.to_undirected()
        total_w = sum(seed_weights.values())
        personalization = {n: (seed_weights.get(n, 0.0) / total_w) for n in UG.nodes()}
        try:
            ppr_scores = nx.pagerank(UG, alpha=0.82, personalization=personalization, weight="weight")
        except Exception:
            ppr_scores = personalization

        # Rank top nodes by PPR mass
        ranked_nodes = sorted(ppr_scores.items(), key=lambda kv: kv[1], reverse=True)[:top_entities]
        max_ppr = ranked_nodes[0][1] if ranked_nodes else 1.0
        selected_ids = {nid for nid, _ in ranked_nodes}

        # Expand 1-hop around seeds to ensure connected subgraph edges
        seed_set = set(seed_weights.keys())
        for s in list(seed_set):
            for nbr in UG.neighbors(s):
                if len(selected_ids) < top_entities + 2:
                    selected_ids.add(nbr)

        matched_nodes: list[dict[str, Any]] = []
        for nid in selected_ids:
            attrs = self.G.nodes[nid]
            rel_score = round(min(0.99, ppr_scores.get(nid, 0.0) / max(max_ppr, 1e-9)), 4)
            matched_nodes.append(
                {
                    "id": nid,
                    "type": attrs.get("type", "实体"),
                    "community": attrs.get("community", ""),
                    "summary": attrs.get("summary", ""),
                    "doc_ids": attrs.get("doc_ids", []),
                    "relevance": rel_score,
                    "ppr_score": round(float(ppr_scores.get(nid, 0.0)), 4),
                    "is_seed": nid in seed_set,
                }
            )
        matched_nodes.sort(key=lambda x: (x["is_seed"], x["relevance"]), reverse=True)

        # Induced directed edges inside the recalled subgraph
        subgraph_edges: list[dict[str, Any]] = []
        for u, v, data in self.G.edges(data=True):
            if u in selected_ids and v in selected_ids:
                subgraph_edges.append(
                    {
                        "source": u,
                        "target": v,
                        "relation": data.get("relation", "关联"),
                        "weight": round(float(data.get("weight", 0.9)), 2),
                    }
                )
        subgraph_edges.sort(
            key=lambda e: ppr_scores.get(e["source"], 0.0) + ppr_scores.get(e["target"], 0.0),
            reverse=True,
        )
        subgraph_edges = subgraph_edges[:14]

        # Rank communities by aggregated PPR mass
        matched_communities: list[dict[str, Any]] = []
        for comm in self.graph_dict.get("communities", []):
            c_ents = comm.get("entities", [])
            overlap = set(c_ents) & selected_ids
            if overlap:
                mass = sum(ppr_scores.get(e, 0.0) for e in overlap)
                c_copy = dict(comm)
                c_copy["matched_entity_count"] = len(overlap)
                c_copy["ppr_mass"] = round(mass, 4)
                matched_communities.append(c_copy)
        matched_communities.sort(key=lambda c: c["ppr_mass"], reverse=True)

        # Map entity PPR scores back to provenance chunks
        chunk_scores: dict[str, float] = {}
        for ch in all_chunks:
            doc_id = ch["doc_id"]
            ch_ents = set(ch.get("entities", []))
            score = 0.0
            # Direct seed entity match in chunk entities
            seed_hits = ch_ents & seed_set
            ppr_hits = ch_ents & selected_ids
            for e in seed_hits:
                score += 0.45 * min(1.0, ppr_scores.get(e, 0.0) / max(max_ppr, 1e-9))
            for e in ppr_hits - seed_hits:
                score += 0.22 * min(1.0, ppr_scores.get(e, 0.0) / max(max_ppr, 1e-9))
            # Document provenance linkage from high-PPR nodes
            for nid in selected_ids:
                if doc_id in self.G.nodes[nid].get("doc_ids", []):
                    score += 0.12 * min(1.0, ppr_scores.get(nid, 0.0) / max(max_ppr, 1e-9))
            if score > 0.05:
                chunk_scores[ch["id"]] = round(min(0.99, score), 4)

        return chunk_scores, {
            "nodes": matched_nodes,
            "edges": subgraph_edges,
            "communities": matched_communities[:3],
        }

    def query_paths(self, source: str, target: str = "") -> dict[str, Any]:
        """Multi-hop simple path discovery or 2-hop ego graph using NetworkX."""
        nodes = self.graph_dict.get("nodes", [])
        node_map = {n["id"]: n for n in nodes}

        def resolve(name: str) -> str | None:
            key = name.strip()
            if not key:
                return None
            if key in node_map:
                return key
            for nid in node_map:
                if key.lower() in nid.lower() or nid.lower() in key.lower():
                    return nid
            return None

        src_id = resolve(source) or (nodes[0]["id"] if nodes else "")
        tgt_id = resolve(target) if target.strip() else None

        UG = self.G.to_undirected()
        paths: list[list[dict[str, Any]]] = []
        highlight_nodes: set[str] = {src_id} if src_id else set()
        highlight_edges: list[dict[str, Any]] = []

        def edge_info(u: str, v: str) -> dict[str, Any]:
            if self.G.has_edge(u, v):
                d = self.G.edges[u, v]
                return {"source": u, "target": v, "relation": d.get("relation", "关联"), "weight": d.get("weight", 0.9)}
            d = self.G.edges[v, u]
            return {"source": v, "target": u, "relation": d.get("relation", "关联"), "weight": d.get("weight", 0.9)}

        if src_id and tgt_id and src_id != tgt_id and src_id in UG and tgt_id in UG:
            try:
                raw_paths = list(nx.all_simple_paths(UG, source=src_id, target=tgt_id, cutoff=4))
                # Sort by shortest hops then highest average edge weight
                raw_paths.sort(key=lambda p: (len(p), -sum(edge_info(p[i], p[i + 1])["weight"] for i in range(len(p) - 1))))
                for p in raw_paths[:3]:
                    edge_seq = []
                    for i in range(len(p) - 1):
                        ei = edge_info(p[i], p[i + 1])
                        edge_seq.append(ei)
                        highlight_nodes.add(p[i])
                        highlight_nodes.add(p[i + 1])
                        if ei not in highlight_edges:
                            highlight_edges.append(ei)
                    paths.append(edge_seq)
            except (nx.NetworkXNoPath, nx.NodeNotFound):
                pass
        elif src_id and src_id in UG:
            ego = nx.ego_graph(UG, src_id, radius=2)
            highlight_nodes.update(ego.nodes())
            for u, v in ego.edges():
                ei = edge_info(u, v)
                if ei not in highlight_edges and len(highlight_edges) < 14:
                    highlight_edges.append(ei)

        return {
            "resolved_source": src_id,
            "resolved_target": tgt_id,
            "paths": paths,
            "highlight_nodes": list(highlight_nodes),
            "highlight_edges": highlight_edges,
            "source_detail": node_map.get(src_id),
            "target_detail": node_map.get(tgt_id) if tgt_id else None,
        }

    def extract_entities_and_relations(self, text: str, title: str = "在线文本片段") -> dict[str, Any]:
        """NLP-based NER & RE using existing graph dictionary + regex domain patterns + jieba.posseg."""
        existing_names = list(self.G.nodes())
        found_entities: list[dict[str, Any]] = []
        seen: set[str] = set()

        # 1. Existing graph entities (dictionary linking)
        for name in existing_names:
            if name in text and name not in seen:
                seen.add(name)
                found_entities.append({"id": name, "type": self.G.nodes[name].get("type", "已有实体"), "is_new": False})

        # 2. Explicitly quoted concepts & technical codes
        patterns = [
            (r"「([^」]{2,16})」|《([^》]{2,18})》|“([^”]{2,14})”", "核心概念"),
            (r"\b[A-Z][A-Za-z0-9\-]{2,15}\b", "技术组件/编号"),
            (r"([\u4e00-\u9fff]{2,6}(?:平台|引擎|网关|模型|服务|系统|机制|策略|索引|模块|规范|中心|风控|设备|故障|缓存|算法|集群|报告))", "架构实体"),
        ]
        for pat, etype in patterns:
            for m in re.finditer(pat, text):
                cand = next((g for g in m.groups() if g), m.group(0)).strip()
                if 2 <= len(cand) <= 16 and cand not in seen:
                    seen.add(cand)
                    found_entities.append({"id": cand, "type": etype, "is_new": True})
                    if len(found_entities) >= 10:
                        break
            if len(found_entities) >= 10:
                break

        # 3. jieba.posseg noun/proper-noun supplement if sparse
        if len(found_entities) < 4:
            for word, flag in pseg.cut(text):
                w = word.strip()
                if flag in ("n", "nt", "nz", "vn", "eng") and 2 <= len(w) <= 10 and w not in seen:
                    seen.add(w)
                    found_entities.append({"id": w, "type": "领域术语", "is_new": True})
                    if len(found_entities) >= 8:
                        break

        # 4. Sentence-level co-occurrence & verb-anchored relation extraction
        ent_ids = [e["id"] for e in found_entities]
        sentences = [s.strip() for s in re.split(r"[。！？；;\n]+", text) if s.strip()]
        edges: list[dict[str, Any]] = []
        edge_keys: set[tuple[str, str]] = set()

        for sent in sentences:
            present = [eid for eid in ent_ids if eid in sent]
            for i in range(len(present) - 1):
                u, v = present[i], present[i + 1]
                if u == v or (u, v) in edge_keys:
                    continue
                # Look for verb hint in span between entities
                pos_u = sent.find(u)
                pos_v = sent.find(v, pos_u + len(u))
                between = sent[pos_u + len(u) : pos_v] if pos_v > pos_u else sent
                rel = "协同关联"
                for verb in RELATION_VERBS:
                    if verb in between:
                        rel = verb
                        break
                edge_keys.add((u, v))
                edges.append({"source": u, "target": v, "relation": rel, "weight": 0.90})

        if not edges and len(ent_ids) >= 2:
            for i in range(len(ent_ids) - 1):
                u, v = ent_ids[i], ent_ids[i + 1]
                if (u, v) not in edge_keys:
                    edge_keys.add((u, v))
                    edges.append({"source": u, "target": v, "relation": "语义关联", "weight": 0.85})

        summary = (
            f"围绕《{title}》抽取了 {len(found_entities)} 个实体（{', '.join(ent_ids[:5])}）"
            f"与 {len(edges)} 条关系三元组，已就绪合并至租户知识图谱。"
        )
        return {
            "model_used": "NLP 词性/句法抽取器 (Qwen2.5-32B 外接兼容)",
            "entities": found_entities,
            "edges": edges,
            "community_summary": summary,
        }

    def rebuild_louvain_communities(self) -> list[dict[str, Any]]:
        """Run real Louvain community detection (NetworkX) and synthesize PageRank-ordered summaries."""
        if self.G.number_of_nodes() == 0:
            return []
        UG = self.G.to_undirected()
        try:
            comm_sets = list(nx.community.louvain_communities(UG, seed=42, weight="weight", resolution=1.0))
        except Exception:
            comm_sets = [set(UG.nodes())]

        # Sort communities largest first
        comm_sets.sort(key=lambda s: len(s), reverse=True)
        node_pr = self.centrality

        new_communities: list[dict[str, Any]] = []
        node_to_comm: dict[str, str] = {}
        for idx, cset in enumerate(comm_sets, start=1):
            members = sorted(cset, key=lambda n: node_pr.get(n, 0.0), reverse=True)
            hub_name = members[0]
            cid = f"L{idx}"
            title = f"{cid} · {hub_name}核心簇"
            for m in members:
                node_to_comm[m] = title
            # Collect dominant relations inside community
            rels: list[str] = []
            for u, v, d in self.G.edges(data=True):
                if u in cset and v in cset and len(rels) < 3:
                    rels.append(f"{u}—{d.get('relation', '关联')}→{v}")
            rel_text = "；".join(rels) if rels else "实体紧密共现"
            summary = (
                f"Louvain 社区检测自动聚类 {len(members)} 个实体，中心枢纽节点为「{hub_name}」"
                f"（Top 实体：{', '.join(members[:5])}）。核心关系：{rel_text}。"
            )
            new_communities.append(
                {
                    "id": cid,
                    "title": title,
                    "entities": members,
                    "summary": summary,
                }
            )

        # Update node community tags consistently
        for node in self.graph_dict.get("nodes", []):
            if node["id"] in node_to_comm:
                node["community"] = node_to_comm[node["id"]]
        self.graph_dict["communities"] = new_communities
        self.rebuild(self.graph_dict)
        return new_communities
