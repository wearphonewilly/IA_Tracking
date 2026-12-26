# -*- coding: utf-8 -*-
"""
Capa de almacenamiento con patrón Repository/Adapter.

Prioridad automática (o forzada vía STORAGE_BACKEND=supabase|firestore|sqlite):
  1. Supabase (PostgREST HTTP API con requests — sin SDK pesado)
  2. Firebase Firestore (si hay credenciales y firebase_admin está instalado)
  3. SQLite local (dashboard.db con migración automática de columnas)
"""

from __future__ import annotations

import json
import os
import sqlite3
from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import requests


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _to_iso(value: Any) -> Optional[str]:
    """Convierte cualquier timestamp/datetime/string a ISO 8601."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    if hasattr(value, "isoformat") and callable(value.isoformat):
        try:
            return value.isoformat()
        except Exception:
            pass
    if isinstance(value, str):
        return value
    return str(value)


def _parse_iso(value: Any) -> Optional[datetime]:
    """Parsea un timestamp ISO/SQLite a datetime UTC (naive->UTC)."""
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    s = str(value).strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
            try:
                return datetime.strptime(s, fmt).replace(tzinfo=timezone.utc)
            except ValueError:
                continue
    return None


def _ensure_list(val: Any) -> List[Any]:
    if isinstance(val, list):
        return val
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            if isinstance(parsed, list):
                return parsed
        except (ValueError, TypeError):
            pass
    return []


def _ensure_dict(val: Any) -> Dict[str, Any]:
    if isinstance(val, dict):
        return val
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            if isinstance(parsed, dict):
                return parsed
        except (ValueError, TypeError):
            pass
    return {}


def _normalize_query(raw: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(raw.get("id", "")),
        "user_id": raw.get("user_id"),
        "name": raw.get("name", ""),
        "keywords": _ensure_list(raw.get("keywords")),
        "competitors": _ensure_list(raw.get("competitors")),
        "prompts": _ensure_dict(raw.get("prompts")),
        "models": _ensure_list(raw.get("models")),
        "created_at": _to_iso(raw.get("created_at")),
        "updated_at": _to_iso(raw.get("updated_at")),
    }


def _normalize_result(raw: Dict[str, Any]) -> Dict[str, Any]:
    pos = raw.get("position")
    if pos is not None:
        try:
            pos = int(round(float(pos)))
        except (ValueError, TypeError):
            pos = None

    vis = raw.get("visibility", 0)
    try:
        vis = float(vis) if vis is not None else 0.0
    except (ValueError, TypeError):
        vis = 0.0

    elapsed = raw.get("elapsed_seconds")
    if elapsed is not None:
        try:
            elapsed = round(float(elapsed), 3)
        except (ValueError, TypeError):
            elapsed = None

    return {
        "id": str(raw.get("id", "")) if raw.get("id") is not None else None,
        "query_id": str(raw.get("query_id", "")),
        "keyword": raw.get("keyword", ""),
        "model_id": raw.get("model_id", ""),
        "prompt_text": raw.get("prompt_text", ""),
        "question_text": raw.get("question_text", ""),
        "language": raw.get("language") or "Español",
        "response_text": raw.get("response_text", ""),
        "sources": _ensure_list(raw.get("sources")),
        "competitors_found": _ensure_list(raw.get("competitors_found")),
        "position": pos,
        "visibility": round(vis, 2),
        "elapsed_seconds": elapsed,
        "tracked_at": _to_iso(raw.get("tracked_at")),
    }


class BaseStorage(ABC):
    """Interfaz común para los backends de almacenamiento."""

    @property
    @abstractmethod
    def backend_name(self) -> str:
        raise NotImplementedError

    @abstractmethod
    def list_queries(self) -> List[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def get_query(self, query_id: str) -> Optional[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def create_query(self, data: Dict[str, Any]) -> str:
        raise NotImplementedError

    @abstractmethod
    def update_query(self, query_id: str, data: Dict[str, Any]) -> bool:
        raise NotImplementedError

    @abstractmethod
    def delete_query(self, query_id: str) -> bool:
        raise NotImplementedError

    @abstractmethod
    def add_tracking_result(self, data: Dict[str, Any]) -> Optional[str]:
        raise NotImplementedError

    @abstractmethod
    def get_query_results(self, query_id: str, limit: int = 200) -> List[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def get_recent_results(
        self, limit: int = 1000, days: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def count_queries(self) -> int:
        raise NotImplementedError

    @abstractmethod
    def count_results(self) -> int:
        raise NotImplementedError


# ============================================================================
# 1. Supabase (PostgREST HTTP API)
# ============================================================================
class SupabaseStorage(BaseStorage):
    def __init__(self, url: str, key: str, timeout: int = 20):
        self.base_url = url.rstrip("/") + "/rest/v1"
        self.key = key
        self.timeout = timeout
        self.session = requests.Session()
        self.session.headers.update(
            {
                "apikey": key,
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            }
        )

    @property
    def backend_name(self) -> str:
        return "supabase"

    def _request(
        self,
        method: str,
        table: str,
        params: Optional[Dict[str, Any]] = None,
        json_body: Optional[Any] = None,
        extra_headers: Optional[Dict[str, str]] = None,
    ) -> requests.Response:
        headers = dict(extra_headers or {})
        url = f"{self.base_url}/{table}"
        resp = self.session.request(
            method,
            url,
            params=params,
            json=json_body,
            headers=headers,
            timeout=self.timeout,
        )
        if resp.status_code >= 400:
            raise RuntimeError(
                f"Supabase {method} {table} failed ({resp.status_code}): {resp.text}"
            )
        return resp

    def list_queries(self) -> List[Dict[str, Any]]:
        resp = self._request(
            "GET",
            "queries",
            params={"select": "*", "order": "updated_at.desc"},
        )
        return [_normalize_query(row) for row in resp.json()]

    def get_query(self, query_id: str) -> Optional[Dict[str, Any]]:
        resp = self._request(
            "GET",
            "queries",
            params={"select": "*", "id": f"eq.{query_id}", "limit": "1"},
        )
        rows = resp.json()
        return _normalize_query(rows[0]) if rows else None

    def create_query(self, data: Dict[str, Any]) -> str:
        now_iso = _utc_now_iso()
        payload: Dict[str, Any] = {
            "name": data.get("name", ""),
            "keywords": _ensure_list(data.get("keywords")),
            "competitors": _ensure_list(data.get("competitors")),
            "prompts": _ensure_dict(data.get("prompts")),
            "models": _ensure_list(data.get("models")),
            "created_at": now_iso,
            "updated_at": now_iso,
        }
        if data.get("user_id"):
            payload["user_id"] = data["user_id"]

        resp = self._request(
            "POST",
            "queries",
            json_body=payload,
            extra_headers={"Prefer": "return=representation"},
        )
        rows = resp.json()
        if not rows:
            raise RuntimeError("Supabase no devolvió el registro creado en queries")
        return str(rows[0]["id"])

    def update_query(self, query_id: str, data: Dict[str, Any]) -> bool:
        payload = {
            "name": data.get("name", ""),
            "keywords": _ensure_list(data.get("keywords")),
            "competitors": _ensure_list(data.get("competitors")),
            "prompts": _ensure_dict(data.get("prompts")),
            "models": _ensure_list(data.get("models")),
            "updated_at": _utc_now_iso(),
        }
        resp = self._request(
            "PATCH",
            "queries",
            params={"id": f"eq.{query_id}"},
            json_body=payload,
            extra_headers={"Prefer": "return=representation"},
        )
        return len(resp.json()) > 0

    def delete_query(self, query_id: str) -> bool:
        # Las filas en tracking_results se eliminan por ON DELETE CASCADE
        resp = self._request(
            "DELETE",
            "queries",
            params={"id": f"eq.{query_id}"},
            extra_headers={"Prefer": "return=representation"},
        )
        return len(resp.json()) > 0

    def add_tracking_result(self, data: Dict[str, Any]) -> Optional[str]:
        pos = data.get("position")
        if pos is not None:
            try:
                pos = int(round(float(pos)))
            except (ValueError, TypeError):
                pos = None

        payload = {
            "query_id": data.get("query_id"),
            "keyword": data.get("keyword", ""),
            "model_id": data.get("model_id", ""),
            "prompt_text": data.get("prompt_text", ""),
            "question_text": data.get("question_text", ""),
            "language": data.get("language") or "Español",
            "response_text": data.get("response_text", ""),
            "sources": _ensure_list(data.get("sources")),
            "competitors_found": _ensure_list(data.get("competitors_found")),
            "position": pos,
            "visibility": round(float(data.get("visibility") or 0.0), 2),
            "elapsed_seconds": (
                round(float(data["elapsed_seconds"]), 3)
                if data.get("elapsed_seconds") is not None
                else None
            ),
            "tracked_at": _to_iso(data.get("tracked_at")) or _utc_now_iso(),
        }
        resp = self._request(
            "POST",
            "tracking_results",
            json_body=payload,
            extra_headers={"Prefer": "return=representation"},
        )
        rows = resp.json()
        return str(rows[0]["id"]) if rows else None

    def get_query_results(self, query_id: str, limit: int = 200) -> List[Dict[str, Any]]:
        resp = self._request(
            "GET",
            "tracking_results",
            params={
                "select": "*",
                "query_id": f"eq.{query_id}",
                "order": "tracked_at.desc",
                "limit": str(limit),
            },
        )
        return [_normalize_result(row) for row in resp.json()]

    def get_recent_results(
        self, limit: int = 1000, days: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        params: Dict[str, Any] = {
            "select": "*",
            "order": "tracked_at.desc",
            "limit": str(limit),
        }
        if days is not None and days > 0:
            cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
            params["tracked_at"] = f"gte.{cutoff}"

        resp = self._request("GET", "tracking_results", params=params)
        return [_normalize_result(row) for row in resp.json()]

    def _count_table(self, table: str) -> int:
        resp = self._request(
            "GET",
            table,
            params={"select": "id", "limit": "0"},
            extra_headers={"Prefer": "count=exact"},
        )
        content_range = resp.headers.get("Content-Range", "")
        if "/" in content_range:
            total_str = content_range.split("/")[-1]
            if total_str.isdigit():
                return int(total_str)
        return 0

    def count_queries(self) -> int:
        return self._count_table("queries")

    def count_results(self) -> int:
        return self._count_table("tracking_results")


# ============================================================================
# 2. Firebase Firestore (legacy / opcional)
# ============================================================================
class FirestoreStorage(BaseStorage):
    def __init__(self):
        import firebase_admin
        from firebase_admin import credentials, firestore

        self._firestore = firestore
        if not firebase_admin._apps:
            if os.path.exists("serviceAccountKey.json"):
                cred = credentials.Certificate("serviceAccountKey.json")
                firebase_admin.initialize_app(cred)
            elif os.getenv("FIREBASE_SERVICE_ACCOUNT"):
                service_account_info = json.loads(os.getenv("FIREBASE_SERVICE_ACCOUNT"))
                cred = credentials.Certificate(service_account_info)
                firebase_admin.initialize_app(cred)
            else:
                firebase_admin.initialize_app()

        self.db = firestore.client()

    @property
    def backend_name(self) -> str:
        return "firestore"

    def list_queries(self) -> List[Dict[str, Any]]:
        docs = (
            self.db.collection("queries")
            .order_by("updated_at", direction=self._firestore.Query.DESCENDING)
            .stream()
        )
        queries = []
        for doc in docs:
            data = doc.to_dict() or {}
            data["id"] = doc.id
            queries.append(_normalize_query(data))
        return queries

    def get_query(self, query_id: str) -> Optional[Dict[str, Any]]:
        doc = self.db.collection("queries").document(query_id).get()
        if not doc.exists:
            return None
        data = doc.to_dict() or {}
        data["id"] = doc.id
        return _normalize_query(data)

    def create_query(self, data: Dict[str, Any]) -> str:
        now = datetime.now(timezone.utc)
        payload = {
            "name": data.get("name", ""),
            "keywords": _ensure_list(data.get("keywords")),
            "competitors": _ensure_list(data.get("competitors")),
            "prompts": _ensure_dict(data.get("prompts")),
            "models": _ensure_list(data.get("models")),
            "created_at": now,
            "updated_at": now,
        }
        if data.get("user_id"):
            payload["user_id"] = data["user_id"]
        _, doc_ref = self.db.collection("queries").add(payload)
        return str(doc_ref.id)

    def update_query(self, query_id: str, data: Dict[str, Any]) -> bool:
        doc_ref = self.db.collection("queries").document(query_id)
        if not doc_ref.get().exists:
            return False
        doc_ref.update(
            {
                "name": data.get("name", ""),
                "keywords": _ensure_list(data.get("keywords")),
                "competitors": _ensure_list(data.get("competitors")),
                "prompts": _ensure_dict(data.get("prompts")),
                "models": _ensure_list(data.get("models")),
                "updated_at": datetime.now(timezone.utc),
            }
        )
        return True

    def delete_query(self, query_id: str) -> bool:
        doc_ref = self.db.collection("queries").document(query_id)
        exists = doc_ref.get().exists
        if not exists:
            return False
        results = (
            self.db.collection("tracking_results")
            .where("query_id", "==", query_id)
            .stream()
        )
        for r in results:
            r.reference.delete()
        doc_ref.delete()
        return True

    def add_tracking_result(self, data: Dict[str, Any]) -> Optional[str]:
        payload = {
            "query_id": str(data.get("query_id", "")),
            "keyword": data.get("keyword", ""),
            "model_id": data.get("model_id", ""),
            "prompt_text": data.get("prompt_text", ""),
            "question_text": data.get("question_text", ""),
            "language": data.get("language") or "Español",
            "response_text": data.get("response_text", ""),
            "sources": _ensure_list(data.get("sources")),
            "competitors_found": _ensure_list(data.get("competitors_found")),
            "position": data.get("position"),
            "visibility": round(float(data.get("visibility") or 0.0), 2),
            "elapsed_seconds": data.get("elapsed_seconds"),
            "tracked_at": datetime.now(timezone.utc),
        }
        _, doc_ref = self.db.collection("tracking_results").add(payload)
        return str(doc_ref.id)

    def get_query_results(self, query_id: str, limit: int = 200) -> List[Dict[str, Any]]:
        docs = (
            self.db.collection("tracking_results")
            .where("query_id", "==", str(query_id))
            .limit(limit)
            .stream()
        )
        rows = []
        for doc in docs:
            d = doc.to_dict() or {}
            d["id"] = doc.id
            rows.append(_normalize_result(d))
        rows.sort(
            key=lambda x: _parse_iso(x.get("tracked_at"))
            or datetime.min.replace(tzinfo=timezone.utc),
            reverse=True,
        )
        return rows

    def get_recent_results(
        self, limit: int = 1000, days: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        docs = (
            self.db.collection("tracking_results")
            .order_by("tracked_at", direction=self._firestore.Query.DESCENDING)
            .limit(limit)
            .stream()
        )
        cutoff = (
            datetime.now(timezone.utc) - timedelta(days=days)
            if days is not None and days > 0
            else None
        )
        rows = []
        for doc in docs:
            d = doc.to_dict() or {}
            d["id"] = doc.id
            norm = _normalize_result(d)
            if cutoff:
                dt = _parse_iso(norm.get("tracked_at"))
                if dt and dt < cutoff:
                    continue
            rows.append(norm)
        return rows

    def count_queries(self) -> int:
        agg = self.db.collection("queries").count().get()
        return int(agg[0][0].value)

    def count_results(self) -> int:
        agg = self.db.collection("tracking_results").count().get()
        return int(agg[0][0].value)


# ============================================================================
# 3. SQLite local (fallback automático compatible con dashboard.db existente)
# ============================================================================
class SQLiteStorage(BaseStorage):
    def __init__(self, db_path: str = "dashboard.db"):
        self.db_path = db_path
        self._init_and_migrate()

    @property
    def backend_name(self) -> str:
        return "sqlite"

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _table_columns(self, conn: sqlite3.Connection, table: str) -> set:
        rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
        return {row["name"] for row in rows}

    def _init_and_migrate(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS queries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    competitors TEXT DEFAULT '[]',
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS keywords (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    query_id INTEGER NOT NULL,
                    keyword TEXT NOT NULL,
                    FOREIGN KEY (query_id) REFERENCES queries(id) ON DELETE CASCADE
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS prompts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    query_id INTEGER NOT NULL,
                    language TEXT NOT NULL,
                    prompt_text TEXT NOT NULL,
                    FOREIGN KEY (query_id) REFERENCES queries(id) ON DELETE CASCADE
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS query_models (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    query_id INTEGER NOT NULL,
                    model_id TEXT NOT NULL,
                    FOREIGN KEY (query_id) REFERENCES queries(id) ON DELETE CASCADE
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS tracking_results (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    query_id INTEGER NOT NULL,
                    keyword TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    prompt_text TEXT NOT NULL,
                    question_text TEXT NOT NULL,
                    language TEXT NOT NULL,
                    response_text TEXT NOT NULL,
                    sources TEXT DEFAULT '[]',
                    competitors_found TEXT DEFAULT '[]',
                    position REAL,
                    visibility REAL,
                    elapsed_seconds REAL,
                    tracked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (query_id) REFERENCES queries(id) ON DELETE CASCADE
                )
                """
            )

            # Migración suave sobre esquemas SQLite existentes
            q_cols = self._table_columns(conn, "queries")
            if "competitors" not in q_cols:
                conn.execute(
                    "ALTER TABLE queries ADD COLUMN competitors TEXT DEFAULT '[]'"
                )

            r_cols = self._table_columns(conn, "tracking_results")
            if "sources" not in r_cols:
                conn.execute(
                    "ALTER TABLE tracking_results ADD COLUMN sources TEXT DEFAULT '[]'"
                )
            if "competitors_found" not in r_cols:
                conn.execute(
                    "ALTER TABLE tracking_results ADD COLUMN competitors_found TEXT DEFAULT '[]'"
                )
            if "elapsed_seconds" not in r_cols:
                conn.execute(
                    "ALTER TABLE tracking_results ADD COLUMN elapsed_seconds REAL"
                )
            conn.commit()

    def _hydrate_query(
        self, conn: sqlite3.Connection, row: sqlite3.Row
    ) -> Dict[str, Any]:
        qid = row["id"]
        keywords = [
            r["keyword"]
            for r in conn.execute(
                "SELECT keyword FROM keywords WHERE query_id = ? ORDER BY id",
                (qid,),
            ).fetchall()
        ]
        prompts_rows = conn.execute(
            "SELECT language, prompt_text FROM prompts WHERE query_id = ? ORDER BY id",
            (qid,),
        ).fetchall()
        prompts: Dict[str, str] = {}
        for pr in prompts_rows:
            lang = pr["language"]
            text = pr["prompt_text"] or ""
            if lang in prompts and prompts[lang]:
                prompts[lang] = f"{prompts[lang]}\n{text}"
            else:
                prompts[lang] = text

        models = [
            r["model_id"]
            for r in conn.execute(
                "SELECT model_id FROM query_models WHERE query_id = ? ORDER BY id",
                (qid,),
            ).fetchall()
        ]
        competitors = _ensure_list(row["competitors"]) if "competitors" in row.keys() else []

        return _normalize_query(
            {
                "id": str(qid),
                "name": row["name"],
                "keywords": keywords,
                "competitors": competitors,
                "prompts": prompts,
                "models": models,
                "created_at": _to_iso(_parse_iso(row["created_at"])),
                "updated_at": _to_iso(_parse_iso(row["updated_at"])),
            }
        )

    def _row_to_result(self, row: sqlite3.Row) -> Dict[str, Any]:
        d = dict(row)
        d["id"] = str(d["id"])
        d["query_id"] = str(d["query_id"])
        d["tracked_at"] = _to_iso(_parse_iso(d.get("tracked_at")))
        return _normalize_result(d)

    def list_queries(self) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM queries ORDER BY updated_at DESC, id DESC"
            ).fetchall()
            return [self._hydrate_query(conn, row) for row in rows]

    def get_query(self, query_id: str) -> Optional[Dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM queries WHERE id = ?", (query_id,)
            ).fetchone()
            if not row:
                return None
            return self._hydrate_query(conn, row)

    def create_query(self, data: Dict[str, Any]) -> str:
        now_iso = _utc_now_iso()
        keywords = _ensure_list(data.get("keywords"))
        competitors = _ensure_list(data.get("competitors"))
        prompts = _ensure_dict(data.get("prompts"))
        models = _ensure_list(data.get("models"))

        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO queries (name, competitors, created_at, updated_at)
                VALUES (?, ?, ?, ?)
                """,
                (data.get("name", ""), json.dumps(competitors), now_iso, now_iso),
            )
            qid = cur.lastrowid

            for kw in keywords:
                conn.execute(
                    "INSERT INTO keywords (query_id, keyword) VALUES (?, ?)",
                    (qid, str(kw)),
                )
            for lang, p_text in prompts.items():
                conn.execute(
                    "INSERT INTO prompts (query_id, language, prompt_text) VALUES (?, ?, ?)",
                    (qid, str(lang), str(p_text)),
                )
            for model_id in models:
                conn.execute(
                    "INSERT INTO query_models (query_id, model_id) VALUES (?, ?)",
                    (qid, str(model_id)),
                )
            conn.commit()
            return str(qid)

    def update_query(self, query_id: str, data: Dict[str, Any]) -> bool:
        now_iso = _utc_now_iso()
        keywords = _ensure_list(data.get("keywords"))
        competitors = _ensure_list(data.get("competitors"))
        prompts = _ensure_dict(data.get("prompts"))
        models = _ensure_list(data.get("models"))

        with self._connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM queries WHERE id = ?", (query_id,)
            ).fetchone()
            if not exists:
                return False

            conn.execute(
                "UPDATE queries SET name = ?, competitors = ?, updated_at = ? WHERE id = ?",
                (data.get("name", ""), json.dumps(competitors), now_iso, query_id),
            )
            conn.execute("DELETE FROM keywords WHERE query_id = ?", (query_id,))
            conn.execute("DELETE FROM prompts WHERE query_id = ?", (query_id,))
            conn.execute("DELETE FROM query_models WHERE query_id = ?", (query_id,))

            for kw in keywords:
                conn.execute(
                    "INSERT INTO keywords (query_id, keyword) VALUES (?, ?)",
                    (query_id, str(kw)),
                )
            for lang, p_text in prompts.items():
                conn.execute(
                    "INSERT INTO prompts (query_id, language, prompt_text) VALUES (?, ?, ?)",
                    (query_id, str(lang), str(p_text)),
                )
            for model_id in models:
                conn.execute(
                    "INSERT INTO query_models (query_id, model_id) VALUES (?, ?)",
                    (query_id, str(model_id)),
                )
            conn.commit()
            return True

    def delete_query(self, query_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM queries WHERE id = ?", (query_id,))
            conn.commit()
            return cur.rowcount > 0

    def add_tracking_result(self, data: Dict[str, Any]) -> Optional[str]:
        now_iso = _to_iso(data.get("tracked_at")) or _utc_now_iso()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO tracking_results (
                    query_id, keyword, model_id, prompt_text, question_text,
                    language, response_text, sources, competitors_found,
                    position, visibility, elapsed_seconds, tracked_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data.get("query_id"),
                    data.get("keyword", ""),
                    data.get("model_id", ""),
                    data.get("prompt_text", ""),
                    data.get("question_text", ""),
                    data.get("language") or "Español",
                    data.get("response_text", ""),
                    json.dumps(_ensure_list(data.get("sources"))),
                    json.dumps(_ensure_list(data.get("competitors_found"))),
                    data.get("position"),
                    round(float(data.get("visibility") or 0.0), 2),
                    data.get("elapsed_seconds"),
                    now_iso,
                ),
            )
            conn.commit()
            return str(cur.lastrowid)

    def get_query_results(self, query_id: str, limit: int = 200) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM tracking_results
                WHERE query_id = ?
                ORDER BY tracked_at DESC, id DESC
                LIMIT ?
                """,
                (query_id, limit),
            ).fetchall()
            return [self._row_to_result(r) for r in rows]

    def get_recent_results(
        self, limit: int = 1000, days: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM tracking_results ORDER BY tracked_at DESC, id DESC LIMIT ?",
                (limit,),
            ).fetchall()
            results = [self._row_to_result(r) for r in rows]

        if days is not None and days > 0:
            cutoff = datetime.now(timezone.utc) - timedelta(days=days)
            results = [
                r
                for r in results
                if (_parse_iso(r.get("tracked_at")) or datetime.min.replace(tzinfo=timezone.utc))
                >= cutoff
            ]
        return results

    def count_queries(self) -> int:
        with self._connect() as conn:
            return int(conn.execute("SELECT COUNT(*) FROM queries").fetchone()[0])

    def count_results(self) -> int:
        with self._connect() as conn:
            return int(
                conn.execute("SELECT COUNT(*) FROM tracking_results").fetchone()[0]
            )


# ============================================================================
# Factory
# ============================================================================
def is_supabase_configured() -> bool:
    url = os.getenv("SUPABASE_URL", "").strip()
    key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
        or os.getenv("SUPABASE_KEY", "").strip()
    )
    return bool(url and key)


def is_firebase_configured() -> bool:
    has_creds = os.path.exists("serviceAccountKey.json") or bool(
        os.getenv("FIREBASE_SERVICE_ACCOUNT", "").strip()
    )
    if not has_creds:
        return False
    try:
        import firebase_admin  # noqa: F401

        return True
    except ImportError:
        return False


def get_storage() -> BaseStorage:
    """
    Devuelve el backend de almacenamiento configurado:
      - STORAGE_BACKEND=supabase|firestore|sqlite (forzado)
      - Auto: Supabase -> Firestore -> SQLite (dashboard.db)
    """
    forced = os.getenv("STORAGE_BACKEND", "").strip().lower()
    default_db_path = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "dashboard.db"
    )
    db_path = os.getenv("SQLITE_DB_PATH", "").strip()
    if not db_path:
        if os.getenv("VERCEL"):
            import shutil
            tmp_db_path = "/tmp/dashboard.db"
            if not os.path.exists(tmp_db_path) and os.path.exists(default_db_path):
                try:
                    shutil.copy2(default_db_path, tmp_db_path)
                except OSError:
                    pass
            db_path = tmp_db_path
        else:
            db_path = default_db_path

    if forced == "supabase":
        url = os.getenv("SUPABASE_URL", "").strip()
        key = (
            os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
            or os.getenv("SUPABASE_KEY", "").strip()
        )
        if not url or not key:
            raise RuntimeError(
                "STORAGE_BACKEND=supabase pero faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY/SUPABASE_KEY"
            )
        return SupabaseStorage(url, key)

    if forced == "firestore":
        return FirestoreStorage()

    if forced == "sqlite":
        return SQLiteStorage(db_path)

    # Selección automática
    if is_supabase_configured():
        url = os.getenv("SUPABASE_URL", "").strip()
        key = (
            os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
            or os.getenv("SUPABASE_KEY", "").strip()
        )
        return SupabaseStorage(url, key)

    if is_firebase_configured():
        try:
            return FirestoreStorage()
        except Exception as exc:
            print(f"[storage] Firestore no disponible ({exc}), usando SQLite.")

    return SQLiteStorage(db_path)
