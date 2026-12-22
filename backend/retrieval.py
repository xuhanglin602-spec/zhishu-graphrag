"""Real hybrid retrieval engine: jieba + Okapi BM25 + TF-IDF/SVD dense vectors + RRF & cross-reranker."""

from __future__ import annotations

import logging
import math
import re
import warnings
from collections import Counter
from typing import Any

import numpy as np
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.preprocessing import normalize

with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    import jieba

jieba.setLogLevel(logging.ERROR)

STOPWORDS: set[str] = {
    "的", "了", "和", "是", "在", "对", "与", "为", "及", "等", "中", "有", "也", "就", "都", "而",
    "并", "或", "且", "将", "把", "被", "向", "从", "到", "于", "以", "按", "由", "其", "之", "这",
    "那", "什么", "如何", "怎么", "哪些", "多少", "吗", "呢", "啊", "吧", "请问", "一下", "进行",
    "可以", "需要", "是否", "关于", "通过", "以及", "时候", "因为", "所以", "如果", "但是",
    "the", "and", "for", "with", "from", "that", "this", "are", "was", "were", "have", "has",
    "not", "but", "can", "will", "how", "what", "when", "where", "why",
}

_TOKEN_CLEAN_RE = re.compile(r"[^\w\u4e00-\u9fff\-\./%]+")
_ASCII_TECH_RE = re.compile(r"[A-Za-z][A-Za-z0-9_\-\./]*|\d+(?:\.\d+)?%?")


def jieba_tokenize(text: str) -> list[str]:
    """Mixed Chinese-English search-mode tokenizer preserving technical codes (e.g. ERR-E402, SP-BRG-7014)."""
    if not text:
        return []
    lowered = text.lower()
    tech_tokens = [m.group(0) for m in _ASCII_TECH_RE.finditer(lowered) if len(m.group(0)) >= 2]
    cleaned = _TOKEN_CLEAN_RE.sub(" ", lowered)
    tokens: list[str] = []
    for raw in jieba.lcut_for_search(cleaned):
        tok = raw.strip()
        if not tok or tok in STOPWORDS:
            continue
        if len(tok) == 1 and not ("\u4e00" <= tok <= "\u9fff"):
            continue
        tokens.append(tok)
    # Keep technical codes with modest repetition weight for exact acronym retrieval
    tokens.extend(tech_tokens)
    return tokens


def whitespace_analyzer(text: str) -> list[str]:
    return jieba_tokenize(text)


class OkapiBM25:
    """Pure-Python Okapi BM25 lexical index with exact IDF and length normalization."""

    def __init__(self, corpus_tokens: list[list[str]], k1: float = 1.5, b: float = 0.75) -> None:
        self.k1 = k1
        self.b = b
        self.corpus_size = len(corpus_tokens)
        self.doc_lens = [len(d) for d in corpus_tokens]
        self.avgdl = (sum(self.doc_lens) / self.corpus_size) if self.corpus_size else 1.0
        self.tfs: list[Counter[str]] = [Counter(d) for d in corpus_tokens]
        df: Counter[str] = Counter()
        for tf in self.tfs:
            for term in tf:
                df[term] += 1
        self.idf: dict[str, float] = {
            term: math.log((self.corpus_size - freq + 0.5) / (freq + 0.5) + 1.0)
            for term, freq in df.items()
        }

    def score(self, query_tokens: list[str]) -> np.ndarray:
        scores = np.zeros(self.corpus_size, dtype=np.float64)
        if self.corpus_size == 0 or not query_tokens:
            return scores
        for term in query_tokens:
            idf = self.idf.get(term)
            if idf is None:
                continue
            for idx in range(self.corpus_size):
                tf = self.tfs[idx].get(term, 0)
                if tf == 0:
                    continue
                denom = tf + self.k1 * (1.0 - self.b + self.b * (self.doc_lens[idx] / self.avgdl))
                scores[idx] += idf * (tf * (self.k1 + 1.0)) / denom
        return scores


class TenantVectorIndex:
    """Tenant-isolated hybrid lexical (Okapi BM25) + dense semantic (TF-IDF + TruncatedSVD LSA) index."""

    def __init__(self, chunks: list[dict[str, Any]], n_components: int = 48) -> None:
        self.chunks = list(chunks)
        self.chunk_map = {c["id"]: c for c in self.chunks}
        self.corpus_texts = [f"{c['doc_title']} {c['content']}" for c in self.chunks]
        self.corpus_tokens = [jieba_tokenize(t) for t in self.corpus_texts]
        self.bm25 = OkapiBM25(self.corpus_tokens)

        self.vectorizer: TfidfVectorizer | None = None
        self.svd: TruncatedSVD | None = None
        self.dense_matrix: np.ndarray = np.zeros((0, 0), dtype=np.float64)
        self.dimension: int = 0
        self._build_dense_index(n_components)

    def _build_dense_index(self, target_dim: int) -> None:
        n_samples = len(self.corpus_texts)
        if n_samples == 0:
            return
        self.vectorizer = TfidfVectorizer(
            tokenizer=whitespace_analyzer,
            token_pattern=None,
            ngram_range=(1, 2),
            sublinear_tf=True,
            min_df=1,
        )
        tfidf_mat = self.vectorizer.fit_transform(self.corpus_texts)
        n_features = tfidf_mat.shape[1]

        # Clamp TruncatedSVD components safely for small tenant corpora
        k = min(target_dim, n_samples - 1, n_features - 1)
        if k >= 2:
            self.svd = TruncatedSVD(n_components=k, random_state=42)
            raw_dense = self.svd.fit_transform(tfidf_mat)
            self.dense_matrix = normalize(raw_dense, norm="l2", axis=1)
            self.dimension = k
        else:
            self.svd = None
            self.dense_matrix = normalize(tfidf_mat.toarray(), norm="l2", axis=1)
            self.dimension = int(self.dense_matrix.shape[1])

    def embed_texts(self, texts: list[str]) -> np.ndarray:
        """Project arbitrary text(s) into the tenant's L2-normalized semantic vector space."""
        if not texts:
            return np.zeros((0, self.dimension), dtype=np.float64)
        if self.vectorizer is None:
            return np.zeros((len(texts), 1), dtype=np.float64)
        tfidf = self.vectorizer.transform(texts)
        if self.svd is not None:
            raw = self.svd.transform(tfidf)
        else:
            raw = tfidf.toarray()
        return normalize(raw, norm="l2", axis=1)

    def search_vector_and_bm25(self, query: str) -> list[dict[str, Any]]:
        if not self.chunks:
            return []
        q_tokens = jieba_tokenize(query)
        q_vec = self.embed_texts([query])[0]

        dense_sims = (self.dense_matrix @ q_vec) if self.dense_matrix.size > 0 else np.zeros(len(self.chunks))
        # Also blend direct TF-IDF cosine to keep exact rare-term recall crisp when LSA smooths
        if self.vectorizer is not None:
            corpus_tfidf = self.vectorizer.transform(self.corpus_texts)
            q_tfidf = self.vectorizer.transform([query])
            tfidf_sims = (corpus_tfidf @ q_tfidf.T).toarray().ravel()
        else:
            tfidf_sims = np.zeros(len(self.chunks))

        bm25_raw = self.bm25.score(q_tokens)
        bm25_max = float(np.max(bm25_raw)) if bm25_raw.size > 0 else 0.0
        bm25_norm = (bm25_raw / bm25_max) if bm25_max > 0 else np.zeros_like(bm25_raw)

        results: list[dict[str, Any]] = []
        for idx, ch in enumerate(self.chunks):
            vec_score = float(max(0.0, min(0.99, 0.55 * max(0.0, float(dense_sims[idx])) + 0.45 * float(tfidf_sims[idx]))))
            b_score = float(max(0.0, min(0.99, float(bm25_norm[idx]))))
            results.append(
                {
                    "chunk_id": ch["id"],
                    "doc_id": ch["doc_id"],
                    "doc_title": ch["doc_title"],
                    "content": ch["content"],
                    "entities": ch.get("entities", []),
                    "vector_score": round(vec_score, 4),
                    "bm25_score": round(b_score, 4),
                    "bm25_raw": round(float(bm25_raw[idx]), 4),
                    "combined_lexical_dense": round(0.58 * vec_score + 0.42 * b_score, 4),
                }
            )
        return results


def fusion_rerank(
    query: str,
    vector_bm25_items: list[dict[str, Any]],
    graph_chunk_scores: dict[str, float],
    entity_centrality: dict[str, float],
    top_k: int = 4,
    vector_weight: float = 0.55,
    graph_weight: float = 0.45,
    use_graph: bool = True,
    use_rerank: bool = True,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Perform Weighted Reciprocal Rank Fusion (RRF) + multi-feature cross-reranking.

    Returns: (vector_results, graph_results, fused_results)
    """
    k0 = 12.0
    # Dense vector ranking
    vec_ranked = sorted(vector_bm25_items, key=lambda x: (x["vector_score"], x["bm25_score"]), reverse=True)
    bm25_ranked = sorted(vector_bm25_items, key=lambda x: x["bm25_score"], reverse=True)
    # Graph PPR chunk ranking
    graph_ranked: list[dict[str, Any]] = []
    if use_graph:
        for item in vector_bm25_items:
            gs = graph_chunk_scores.get(item["chunk_id"], 0.0)
            if gs > 0:
                g_item = dict(item)
                g_item["graph_score"] = round(gs, 4)
                graph_ranked.append(g_item)
        graph_ranked.sort(key=lambda x: x["graph_score"], reverse=True)

    vec_rank_map = {item["chunk_id"]: rank + 1 for rank, item in enumerate(vec_ranked)}
    bm25_rank_map = {item["chunk_id"]: rank + 1 for rank, item in enumerate(bm25_ranked)}
    graph_rank_map = {item["chunk_id"]: rank + 1 for rank, item in enumerate(graph_ranked)}
    q_tokens = set(jieba_tokenize(query))

    fused: list[dict[str, Any]] = []
    for item in vector_bm25_items:
        cid = item["chunk_id"]
        vs = item["vector_score"]
        bs = item["bm25_score"]
        gs = round(graph_chunk_scores.get(cid, 0.0), 4) if use_graph else 0.0

        if use_rerank:
            # Stage 1: Weighted RRF over dense vector, BM25 lexical, and graph PPR ranks
            w_dense = vector_weight * 0.62
            w_bm25 = vector_weight * 0.38
            w_graph = graph_weight if use_graph else 0.0
            rrf = (w_dense / (k0 + vec_rank_map[cid])) + (w_bm25 / (k0 + bm25_rank_map[cid]))
            if use_graph and cid in graph_rank_map:
                rrf += w_graph / (k0 + graph_rank_map[cid])
            max_rrf = (w_dense + w_bm25 + (w_graph if use_graph else 0.0)) / (k0 + 1.0)
            rrf_norm = min(1.0, rrf / max(max_rrf, 1e-9))

            # Stage 2: Cross-feature reranker (token coverage + entity centrality)
            c_tokens = set(jieba_tokenize(f"{item['doc_title']} {item['content']}"))
            coverage = (len(q_tokens & c_tokens) / max(1, len(q_tokens))) if q_tokens else 0.0
            ch_ents = item.get("entities", [])
            cent = max((entity_centrality.get(e, 0.0) for e in ch_ents), default=0.0) if use_graph else 0.0

            final_score = round(
                min(
                    0.99,
                    0.34 * rrf_norm
                    + 0.24 * vs
                    + 0.16 * bs
                    + (0.16 * gs if use_graph else 0.0)
                    + 0.07 * coverage
                    + 0.03 * min(1.0, cent * 8.0),
                ),
                4,
            )
            if use_graph and gs > 0.05 and (vs > 0.08 or bs > 0.08):
                source_tag = "向量+BM25+图谱PPR"
            elif use_graph and gs > 0.05:
                source_tag = "图谱PPR召回"
            elif bs > 0.15 and vs > 0.10:
                source_tag = "向量+BM25混合"
            else:
                source_tag = "语义向量召回"
        else:
            # Degraded coarse ranking without reranker (pure dense vector truncation)
            final_score = round(vs, 4)
            source_tag = "粗排直出 (无精排)"

        fused.append(
            {
                "chunk_id": cid,
                "doc_id": item["doc_id"],
                "doc_title": item["doc_title"],
                "content": item["content"],
                "entities": item.get("entities", []),
                "vector_score": vs,
                "bm25_score": bs,
                "graph_score": gs,
                "final_score": final_score,
                "source_tag": source_tag,
            }
        )

    fused.sort(key=lambda x: (x["final_score"], x["vector_score"]), reverse=True)
    return vec_ranked[: max(top_k, 5)], graph_ranked[: max(top_k, 5)], fused[:top_k]
