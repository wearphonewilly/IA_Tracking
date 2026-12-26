# -*- coding: utf-8 -*-
"""
Backend Flask para el Dashboard de Medición de IAs (IA_Tracking).
"""

from __future__ import annotations

import os
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request, send_from_directory
from flask_cors import CORS

from storage import (
    _parse_iso,
    get_storage,
    is_firebase_configured,
    is_supabase_configured,
)

# Cargar variables de entorno
load_dotenv()

app = Flask(__name__)
CORS(app)

# Configuración de API Keys (solo se leen en servidor, nunca se exponen)
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GOOGLE_API_KEY = os.getenv("GOOGLE_API_KEY", "").strip()
OPEN_ROUTER_KEY = os.getenv("OPEN_ROUTER_KEY", "").strip()
PERPLEXITY_API_KEY = os.getenv("PERPLEXITY_API_KEY", "").strip()
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "").strip()

# Inicialización de la capa de almacenamiento (Supabase -> Firestore -> SQLite)
storage = get_storage()
print(f"[app] Storage backend activo: {storage.backend_name}")


@app.context_processor
def inject_globals():
    return {
        "firebase_api_key": os.getenv("FIREBASE_API_KEY"),
        "storage_backend": storage.backend_name,
    }


# Modelos disponibles
AVAILABLE_MODELS: List[Dict[str, Any]] = [
    {
        "id": "meta-llama/llama-4-maverick-17b-128e-instruct",
        "name": "Llama 4 Maverick",
        "provider": "groq",
        "params": {
            "temperature": 1,
            "max_completion_tokens": 1024,
            "top_p": 1,
        },
    },
    {
        "id": "meta-llama/llama-4-scout-17b-16e-instruct",
        "name": "Llama 4 Scout",
        "provider": "groq",
        "params": {
            "temperature": 1,
            "max_completion_tokens": 1024,
            "top_p": 1,
        },
    },
    {
        "id": "qwen/qwen3-32b",
        "name": "Qwen 3",
        "provider": "groq",
        "params": {
            "temperature": 0.6,
            "max_completion_tokens": 4096,
            "top_p": 0.95,
            "reasoning_effort": "default",
        },
    },
    {
        "id": "llama-3.1-8b-instant",
        "name": "Llama 3.1 8B Instant",
        "provider": "groq",
        "params": {
            "temperature": 1,
            "max_completion_tokens": 1024,
            "top_p": 1,
        },
    },
    {
        "id": "openai/gpt-oss-120b",
        "name": "SambaNova GPT-OSS 120B",
        "provider": "groq",
        "params": {
            "temperature": 1,
            "max_completion_tokens": 8192,
            "top_p": 1,
            "reasoning_effort": "medium",
        },
    },
    {
        "id": "gpt-5.2",
        "name": "GPT 5.2",
        "provider": "openai",
        "params": {
            "temperature": 1,
            "max_completion_tokens": 4096,
            "top_p": 1,
            "reasoning_effort": "medium",
        },
    },
    {
        "id": "gemini-2.0-flash",
        "name": "Gemini 2.0 Flash",
        "provider": "google",
    },
    {
        "id": "deepseek-chat",
        "name": "DeepSeek Chat",
        "provider": "openrouter",
    },
    {
        "id": "openai/gpt-5.2-chat",
        "name": "GPT 5.2 (via OpenRouter)",
        "provider": "openrouter",
    },
    {
        "id": "sonar-pro",
        "name": "Perplexity Sonar Pro",
        "provider": "perplexity",
    },
    {
        "id": "sonar-reasoning-pro",
        "name": "Perplexity Sonar Reasoning Pro",
        "provider": "perplexity",
    },
]

MODEL_NAME_MAP: Dict[str, str] = {m["id"]: m["name"] for m in AVAILABLE_MODELS}


def _provider_configured(provider: str) -> bool:
    return {
        "groq": bool(GROQ_API_KEY),
        "google": bool(GOOGLE_API_KEY),
        "openrouter": bool(OPEN_ROUTER_KEY),
        "openai": bool(OPENAI_API_KEY),
        "perplexity": bool(PERPLEXITY_API_KEY),
    }.get(provider, False)


def _sqlite_available() -> bool:
    db_path = os.getenv("SQLITE_DB_PATH", "").strip() or os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "dashboard.db"
    )
    return os.path.exists(db_path) or os.access(os.path.dirname(db_path) or ".", os.W_OK)


# ============================================================================
# Clientes de proveedores de IA
# ============================================================================
def query_groq(
    model: str, prompt: str, api_key: str, params: Optional[Dict[str, Any]] = None
) -> Tuple[str, float, List[str]]:
    """Consulta a un modelo Groq con parámetros personalizados."""
    if not api_key:
        raise ValueError("GROQ_API_KEY no configurada")
    from groq import Groq

    client = Groq(api_key=api_key)
    request_params: Dict[str, Any] = {
        "messages": [{"role": "user", "content": prompt}],
        "model": model,
        "temperature": 0.2,
        "max_tokens": 1024,
        "stream": False,
    }
    if params:
        if "temperature" in params:
            request_params["temperature"] = params["temperature"]
        if "top_p" in params:
            request_params["top_p"] = params["top_p"]
        if "max_completion_tokens" in params:
            request_params["max_completion_tokens"] = params["max_completion_tokens"]
            request_params.pop("max_tokens", None)
        if "reasoning_effort" in params:
            request_params["reasoning_effort"] = params["reasoning_effort"]

    start = time.time()
    chat_completion = client.chat.completions.create(**request_params)
    elapsed = round(time.time() - start, 3)
    content = chat_completion.choices[0].message.content
    if not content or not content.strip():
        raise ValueError("Respuesta vacía o nula en Groq")
    return content, elapsed, []


def query_gemini(prompt: str, api_key: str) -> Tuple[str, float, List[str]]:
    """Consulta a Gemini."""
    if not api_key:
        raise ValueError("GOOGLE_API_KEY no configurada")
    from google import generativeai as genai

    genai.configure(api_key=api_key)
    model = genai.GenerativeModel("gemini-2.0-flash")
    start = time.time()
    response = model.generate_content(prompt)
    elapsed = round(time.time() - start, 3)

    citations: List[str] = []
    if hasattr(response, "text") and response.text:
        content = response.text
    elif hasattr(response, "candidates") and response.candidates:
        candidate = response.candidates[0]
        content = candidate.content.parts[0].text
        if hasattr(candidate, "citation_metadata") and candidate.citation_metadata:
            for citation in candidate.citation_metadata.citation_sources:
                if hasattr(citation, "uri") and citation.uri:
                    citations.append(citation.uri)
    else:
        raise ValueError("Respuesta vacía o nula en Gemini")
    return content, elapsed, citations


def query_openrouter(model: str, prompt: str, api_key: str) -> Tuple[str, float, List[str]]:
    """Consulta a un modelo a través de OpenRouter."""
    if not api_key:
        raise ValueError("OPEN_ROUTER_KEY no configurada")

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    data = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.2,
        "max_tokens": 1024,
    }
    start = time.time()
    response = requests.post(
        "https://openrouter.ai/api/v1/chat/completions",
        headers=headers,
        json=data,
        timeout=60,
    )
    elapsed = round(time.time() - start, 3)
    response.raise_for_status()
    result = response.json()
    content = result["choices"][0]["message"]["content"]
    if not content or not content.strip():
        raise ValueError("Respuesta vacía o nula en OpenRouter")
    return content, elapsed, []


def query_openai(
    model: str, prompt: str, api_key: str, params: Optional[Dict[str, Any]] = None
) -> Tuple[str, float, List[str]]:
    """Consulta a un modelo OpenAI. Devuelve siempre (content, elapsed, citations)."""
    if not api_key:
        raise ValueError("OPENAI_API_KEY no configurada")
    from openai import OpenAI

    client = OpenAI(api_key=api_key)
    request_params: Dict[str, Any] = {
        "messages": [{"role": "user", "content": prompt}],
        "model": model,
        "temperature": 1,
        "max_tokens": 2048,
    }
    if params:
        if "temperature" in params:
            request_params["temperature"] = params["temperature"]
        if "top_p" in params:
            request_params["top_p"] = params["top_p"]
        if "max_completion_tokens" in params:
            request_params["max_completion_tokens"] = params["max_completion_tokens"]
            request_params.pop("max_tokens", None)
        if "reasoning_effort" in params:
            request_params["reasoning_effort"] = params["reasoning_effort"]

    start = time.time()
    chat_completion = client.chat.completions.create(**request_params)
    elapsed = round(time.time() - start, 3)
    content = chat_completion.choices[0].message.content
    if not content or not content.strip():
        raise ValueError("Respuesta vacía o nula en OpenAI")
    return content, elapsed, []


def query_perplexity(model: str, prompt: str, api_key: str) -> Tuple[str, float, List[str]]:
    """Consulta a un modelo Perplexity."""
    if not api_key:
        raise ValueError("PERPLEXITY_API_KEY no configurada")

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    data = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.2,
        "max_tokens": 1024,
    }
    start = time.time()
    response = requests.post(
        "https://api.perplexity.ai/chat/completions",
        headers=headers,
        json=data,
        timeout=60,
    )
    elapsed = round(time.time() - start, 3)
    response.raise_for_status()
    result = response.json()
    content = result["choices"][0]["message"]["content"]
    citations = result.get("citations", []) or []
    if not content or not content.strip():
        raise ValueError("Respuesta vacía o nula en Perplexity")
    return content, elapsed, citations


# ============================================================================
# Helpers de análisis y tracking
# ============================================================================
def find_keyword_position(response: str, keyword: str) -> Optional[int]:
    """Encuentra la posición de una keyword basada en el número de párrafo (1-indexado)."""
    if not response or not keyword:
        return None
    pos_idx = response.lower().find(keyword.lower())
    if pos_idx == -1:
        return None
    return response[:pos_idx].count("\n") + 1


def calculate_visibility(response: str, keyword: str) -> float:
    """Calcula la visibilidad de una keyword (0-100%)."""
    if not response or not keyword:
        return 0.0
    response_lower = response.lower()
    keyword_lower = keyword.lower()
    count = response_lower.count(keyword_lower)
    if count == 0:
        return 0.0

    pos_idx = response_lower.find(keyword_lower)
    relative_pos = pos_idx / max(len(response), 1)
    visibility = min(100.0, count * 20.0 * (1.0 - relative_pos))
    return round(visibility, 2)


def find_competitors_in_response(response: str, competitors: List[str]) -> List[str]:
    """Devuelve los nombres de competidores mencionados en la respuesta (case-insensitive)."""
    if not response or not competitors:
        return []
    response_lower = response.lower()
    found: List[str] = []
    for comp in competitors:
        name = str(comp).strip()
        if name and name.lower() in response_lower:
            found.append(name)
    return found


def _count_questions(prompts: Dict[str, Any]) -> int:
    total = 0
    for p_text in (prompts or {}).values():
        if isinstance(p_text, str):
            total += len([line for line in p_text.split("\n") if line.strip()])
    return total


def run_tracking_for_query(query_id: str) -> Optional[Dict[str, Any]]:
    """
    Ejecuta el tracking completo de una query y guarda los resultados.
    Devuelve None si la query no existe.
    """
    query_data = storage.get_query(query_id)
    if not query_data:
        return None

    keywords = query_data.get("keywords", [])
    competitors = query_data.get("competitors", [])
    prompts = query_data.get("prompts", {})
    model_ids = query_data.get("models", [])

    results: List[Dict[str, Any]] = []
    succeeded = 0
    failed = 0

    for language, prompt_template in prompts.items():
        if not isinstance(prompt_template, str):
            continue
        question_lines = [line.strip() for line in prompt_template.split("\n") if line.strip()]

        for question_text in question_lines:
            for keyword in keywords:
                prompt = question_text.replace("{keyword}", keyword)

                for model_id in model_ids:
                    model_info = next(
                        (m for m in AVAILABLE_MODELS if m["id"] == model_id), None
                    )
                    if not model_info:
                        continue

                    try:
                        provider = model_info["provider"]
                        params = model_info.get("params", {})

                        if provider == "groq":
                            response, elapsed, sources = query_groq(
                                model_id, prompt, GROQ_API_KEY, params
                            )
                        elif provider == "openai":
                            response, elapsed, sources = query_openai(
                                model_id, prompt, OPENAI_API_KEY, params
                            )
                        elif provider == "google":
                            response, elapsed, sources = query_gemini(prompt, GOOGLE_API_KEY)
                        elif provider == "openrouter":
                            openrouter_model = (
                                "deepseek/deepseek-chat"
                                if model_id == "deepseek-chat"
                                else model_id
                            )
                            response, elapsed, sources = query_openrouter(
                                openrouter_model, prompt, OPEN_ROUTER_KEY
                            )
                        elif provider == "perplexity":
                            response, elapsed, sources = query_perplexity(
                                model_id, prompt, PERPLEXITY_API_KEY
                            )
                        else:
                            continue

                        position = find_keyword_position(response, keyword)
                        visibility = calculate_visibility(response, keyword)
                        competitors_found = find_competitors_in_response(response, competitors)

                        storage.add_tracking_result(
                            {
                                "query_id": query_id,
                                "keyword": keyword,
                                "model_id": model_id,
                                "prompt_text": prompt,
                                "question_text": question_text,
                                "language": language,
                                "response_text": response,
                                "sources": sources,
                                "competitors_found": competitors_found,
                                "position": position,
                                "visibility": visibility,
                                "elapsed_seconds": elapsed,
                                "tracked_at": datetime.now(timezone.utc),
                            }
                        )

                        succeeded += 1
                        results.append(
                            {
                                "keyword": keyword,
                                "model": model_id,
                                "question": question_text,
                                "position": position,
                                "visibility": visibility,
                                "elapsed_seconds": elapsed,
                                "competitors_found": competitors_found,
                                "sources_count": len(sources),
                                "success": True,
                            }
                        )
                    except Exception as exc:
                        failed += 1
                        print(f"[track] Error tracking '{keyword}' on '{model_id}': {exc}")
                        results.append(
                            {
                                "keyword": keyword,
                                "model": model_id,
                                "question": question_text,
                                "error": str(exc),
                                "success": False,
                            }
                        )

    return {
        "results": results,
        "summary": {
            "total": succeeded + failed,
            "succeeded": succeeded,
            "failed": failed,
        },
    }


def _safe_days_param(default: int = 30) -> int:
    raw = request.args.get("days", default)
    try:
        days = int(raw)
        return max(1, min(days, 365))
    except (ValueError, TypeError):
        return default


# ============================================================================
# Rutas estáticas (.well-known) y páginas HTML
# ============================================================================
@app.route("/.well-known/<path:filename>")
def well_known(filename: str):
    return send_from_directory(os.path.join(app.root_path, ".well-known"), filename)


@app.route("/")
def index():
    return render_template("dashboard.html")


@app.route("/queries")
def queries_list_page():
    return render_template("queries.html")


@app.route("/query/<query_id>")
def query_detail(query_id: str):
    return render_template("query_detail.html", query_id=query_id)


@app.route("/query/<query_id>/edit")
def edit_query_page(query_id: str):
    return render_template("edit_query.html", query_id=query_id)


@app.route("/reports")
def reports_page():
    return render_template("reports.html")


@app.route("/settings")
def settings_page():
    return render_template("settings.html")


# ============================================================================
# API de salud, configuración y modelos
# ============================================================================
@app.route("/api/health", methods=["GET"])
def api_health():
    return jsonify(
        {
            "status": "ok",
            "storage_backend": storage.backend_name,
            "supabase_configured": is_supabase_configured(),
            "firebase_configured": is_firebase_configured(),
            "sqlite_available": _sqlite_available(),
        }
    )


@app.route("/api/settings/status", methods=["GET"])
def api_settings_status():
    return jsonify(
        {
            "storage_backend": storage.backend_name,
            "providers": {
                "groq": bool(GROQ_API_KEY),
                "google": bool(GOOGLE_API_KEY),
                "openrouter": bool(OPEN_ROUTER_KEY),
                "openai": bool(OPENAI_API_KEY),
                "perplexity": bool(PERPLEXITY_API_KEY),
            },
            "supabase_url_set": bool(os.getenv("SUPABASE_URL", "").strip()),
            "firebase_configured": is_firebase_configured(),
            "model_count": len(AVAILABLE_MODELS),
        }
    )


@app.route("/api/models", methods=["GET"])
def get_models():
    models_out = []
    for m in AVAILABLE_MODELS:
        entry = {
            "id": m["id"],
            "name": m["name"],
            "provider": m["provider"],
            "configured": _provider_configured(m["provider"]),
        }
        if "params" in m:
            entry["params"] = m["params"]
        models_out.append(entry)
    return jsonify(models_out)


# ============================================================================
# API CRUD de Queries
# ============================================================================
@app.route("/api/queries", methods=["GET"])
def get_queries():
    try:
        queries = storage.list_queries()
        enriched: List[Dict[str, Any]] = []

        for q in queries:
            results = storage.get_query_results(q["id"], limit=100)
            recent_results = results[:50]

            keyword_buckets: Dict[str, Dict[str, List[float]]] = {}
            unique_models = set()
            vis_values: List[float] = []
            last_tracked_at: Optional[str] = None

            for r in recent_results:
                kw = r.get("keyword")
                if r.get("model_id"):
                    unique_models.add(r["model_id"])
                if not last_tracked_at and r.get("tracked_at"):
                    last_tracked_at = r["tracked_at"]

                vis = float(r.get("visibility") or 0.0)
                vis_values.append(vis)

                if kw:
                    bucket = keyword_buckets.setdefault(kw, {"vis": [], "pos": []})
                    bucket["vis"].append(vis)
                    if r.get("position") is not None:
                        bucket["pos"].append(float(r["position"]))

            keyword_metrics: Dict[str, Dict[str, Any]] = {}
            for kw, data in keyword_buckets.items():
                recent_vis = data["vis"][:5]
                recent_pos = data["pos"][:5]
                avg_vis = sum(recent_vis) / len(recent_vis) if recent_vis else 0.0
                avg_pos = sum(recent_pos) / len(recent_pos) if recent_pos else None
                keyword_metrics[kw] = {
                    "avg_visibility": round(avg_vis, 1),
                    "avg_position": round(avg_pos, 1) if avg_pos is not None else "-",
                }

            avg_q_vis = round(sum(vis_values) / len(vis_values), 1) if vis_values else 0.0
            total_models = max(len(q.get("models", [])), len(unique_models))

            q["keyword_metrics"] = keyword_metrics
            q["stats"] = {
                "total_keywords": len(q.get("keywords", [])),
                "total_models": total_models,
                "total_questions": _count_questions(q.get("prompts", {})),
                "avg_visibility": avg_q_vis,
                "last_tracked_at": last_tracked_at,
            }
            enriched.append(q)

        return jsonify(enriched)
    except Exception as exc:
        print(f"[api] Error getting queries: {exc}")
        return jsonify({"error": str(exc)}), 500


@app.route("/api/queries/<query_id>", methods=["GET"])
def get_query(query_id: str):
    try:
        query_data = storage.get_query(query_id)
        if not query_data:
            return jsonify({"error": "Query no encontrada"}), 404
        return jsonify(query_data)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/queries", methods=["POST"])
def create_query():
    try:
        data = request.get_json(silent=True) or {}
        if not data.get("name", "").strip():
            return jsonify({"error": "El nombre de la query es obligatorio"}), 400
        new_id = storage.create_query(data)
        return jsonify({"id": new_id, "message": "Query creada correctamente"}), 201
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/queries/<query_id>", methods=["PUT"])
def update_query(query_id: str):
    try:
        data = request.get_json(silent=True) or {}
        updated = storage.update_query(query_id, data)
        if not updated:
            return jsonify({"error": "Query no encontrada"}), 404
        return jsonify({"message": "Query actualizada correctamente"})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/queries/<query_id>", methods=["DELETE"])
def delete_query(query_id: str):
    try:
        storage.delete_query(query_id)
        return jsonify({"message": "Query eliminada correctamente"})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


# ============================================================================
# API de Tracking y Resultados
# ============================================================================
@app.route("/api/queries/<query_id>/track", methods=["POST"])
def track_query(query_id: str):
    try:
        outcome = run_tracking_for_query(query_id)
        if outcome is None:
            return jsonify({"error": "Query no encontrada"}), 404
        return jsonify(
            {
                "results": outcome["results"],
                "summary": outcome["summary"],
                "message": "Tracking completado",
            }
        )
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/queries/<query_id>/results", methods=["GET"])
def get_tracking_results(query_id: str):
    try:
        limit = request.args.get("limit", 200, type=int)
        limit = max(1, min(limit or 200, 1000))
        results = storage.get_query_results(query_id, limit=limit)
        return jsonify(results)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/track-all", methods=["POST"])
def track_all():
    """Ejecuta el tracking real para todas las queries usando el helper compartido."""
    try:
        queries = storage.list_queries()
        queries_processed = 0
        total_checks = 0
        succeeded = 0
        failed = 0

        for q in queries:
            outcome = run_tracking_for_query(q["id"])
            if outcome is None:
                continue
            queries_processed += 1
            summary = outcome["summary"]
            total_checks += summary["total"]
            succeeded += summary["succeeded"]
            failed += summary["failed"]

        return jsonify(
            {
                "message": f"Tracking completado para {queries_processed} queries",
                "summary": {
                    "queries_processed": queries_processed,
                    "total_checks": total_checks,
                    "succeeded": succeeded,
                    "failed": failed,
                },
            }
        )
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


# ============================================================================
# API de Analítica, Ranking, Prompts y Reportes
# ============================================================================
@app.route("/api/stats", methods=["GET"])
def get_stats():
    try:
        active_queries = storage.count_queries()
        total_results = storage.count_results()
        recent = storage.get_recent_results(limit=500)

        vis_sum = 0.0
        vis_count = 0
        mentions_count = 0
        positions: List[float] = []
        top3_count = 0
        unique_models = set()

        now = datetime.now(timezone.utc)
        cutoff_7d = now - timedelta(days=7)
        cutoff_14d = now - timedelta(days=14)

        cur_mentions = 0
        cur_vis: List[float] = []
        prev_mentions = 0
        prev_vis: List[float] = []

        for r in recent:
            vis = r.get("visibility")
            pos = r.get("position")
            if r.get("model_id"):
                unique_models.add(r["model_id"])

            if vis is not None:
                vis_f = float(vis)
                vis_sum += vis_f
                vis_count += 1
                if vis_f > 0:
                    mentions_count += 1

            if pos is not None:
                pos_f = float(pos)
                positions.append(pos_f)
                if pos_f <= 3:
                    top3_count += 1

            dt = _parse_iso(r.get("tracked_at"))
            if dt:
                is_mention = vis is not None and float(vis) > 0
                if dt >= cutoff_7d:
                    if is_mention:
                        cur_mentions += 1
                    if vis is not None:
                        cur_vis.append(float(vis))
                elif dt >= cutoff_14d:
                    if is_mention:
                        prev_mentions += 1
                    if vis is not None:
                        prev_vis.append(float(vis))

        avg_visibility = round(vis_sum / vis_count, 1) if vis_count > 0 else 0.0
        avg_position = round(sum(positions) / len(positions), 1) if positions else None
        top3_rate = round((top3_count / len(positions)) * 100.0, 1) if positions else 0.0

        if prev_mentions > 0:
            mentions_pct = round(((cur_mentions - prev_mentions) / prev_mentions) * 100.0, 1)
        elif cur_mentions > 0:
            mentions_pct = 100.0
        else:
            mentions_pct = 0.0

        cur_avg_vis = (sum(cur_vis) / len(cur_vis)) if cur_vis else 0.0
        prev_avg_vis = (sum(prev_vis) / len(prev_vis)) if prev_vis else 0.0
        visibility_delta = round(cur_avg_vis - prev_avg_vis, 1)

        return jsonify(
            {
                "active_queries": active_queries,
                "total_results": total_results,
                "total_mentions": mentions_count,
                "avg_visibility": avg_visibility,
                "avg_position": avg_position,
                "top3_rate": top3_rate,
                "total_models": len(unique_models),
                "active_models_list": sorted(unique_models),
                "storage_backend": storage.backend_name,
                "trends": {
                    "mentions_pct": mentions_pct,
                    "visibility_delta": visibility_delta,
                },
            }
        )
    except Exception as exc:
        print(f"[api] Error getting stats: {exc}")
        return jsonify({"error": str(exc)}), 500


@app.route("/api/chart-data", methods=["GET"])
def get_chart_data():
    try:
        days = _safe_days_param(30)
        results = storage.get_recent_results(limit=2000, days=days)

        data_by_date: Dict[str, Dict[str, List[float]]] = {}
        all_brands = set()

        for r in results:
            dt = _parse_iso(r.get("tracked_at"))
            if not dt:
                continue
            date_str = dt.strftime("%Y-%m-%d")
            brand = r.get("keyword")
            if not brand:
                continue
            vis = float(r.get("visibility") or 0.0)

            all_brands.add(brand)
            day_map = data_by_date.setdefault(date_str, {})
            day_map.setdefault(brand, []).append(vis)

        sorted_dates = sorted(data_by_date.keys())
        colors = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899"]

        datasets = []
        for idx, brand in enumerate(sorted(all_brands)):
            points = []
            for d in sorted_dates:
                vals = data_by_date[d].get(brand, [])
                avg = (sum(vals) / len(vals)) if vals else 0.0
                points.append(round(avg, 1))
            color = colors[idx % len(colors)]
            datasets.append(
                {
                    "label": brand,
                    "data": points,
                    "borderColor": color,
                    "backgroundColor": f"{color}1A",
                    "fill": True,
                    "tension": 0.4,
                }
            )

        return jsonify({"labels": sorted_dates, "datasets": datasets})
    except Exception as exc:
        print(f"[api] Error chart data: {exc}")
        return jsonify({"error": str(exc)}), 500


@app.route("/api/ranking", methods=["GET"])
def get_ranking():
    try:
        results = storage.get_recent_results(limit=1000)
        total_samples = len(results)
        now = datetime.now(timezone.utc)
        cutoff_7d = now - timedelta(days=7)
        cutoff_14d = now - timedelta(days=14)

        brand_stats: Dict[str, Dict[str, Any]] = {}
        competitor_mentions: Dict[str, int] = {}

        for r in results:
            brand = r.get("keyword")
            vis = float(r.get("visibility") or 0.0)
            pos = r.get("position")
            dt = _parse_iso(r.get("tracked_at"))

            if brand:
                st = brand_stats.setdefault(
                    brand,
                    {
                        "total_vis": 0.0,
                        "count": 0,
                        "mentions": 0,
                        "positions": [],
                        "cur_vis": [],
                        "prev_vis": [],
                    },
                )
                st["total_vis"] += vis
                st["count"] += 1
                if vis > 0:
                    st["mentions"] += 1
                if pos is not None:
                    st["positions"].append(float(pos))
                if dt:
                    if dt >= cutoff_7d:
                        st["cur_vis"].append(vis)
                    elif dt >= cutoff_14d:
                        st["prev_vis"].append(vis)

            for comp in r.get("competitors_found") or []:
                comp_name = str(comp).strip()
                if comp_name:
                    competitor_mentions[comp_name] = competitor_mentions.get(comp_name, 0) + 1

        ranking: List[Dict[str, Any]] = []
        seen_lower = set()

        for brand, st in brand_stats.items():
            seen_lower.add(brand.lower())
            avg_vis = (st["total_vis"] / st["count"]) if st["count"] else 0.0
            avg_pos = (
                round(sum(st["positions"]) / len(st["positions"]), 1)
                if st["positions"]
                else None
            )
            cur_avg = (sum(st["cur_vis"]) / len(st["cur_vis"])) if st["cur_vis"] else 0.0
            prev_avg = (sum(st["prev_vis"]) / len(st["prev_vis"])) if st["prev_vis"] else 0.0
            trend = round(cur_avg - prev_avg, 1) if st["prev_vis"] else 0.0

            ranking.append(
                {
                    "brand": brand,
                    "is_competitor": False,
                    "share_of_voice": round(avg_vis, 1),
                    "avg_position": avg_pos,
                    "mentions": st["mentions"],
                    "trend": trend,
                }
            )

        for comp_name, comp_count in competitor_mentions.items():
            if comp_name.lower() in seen_lower:
                continue
            sov = (comp_count / total_samples * 100.0) if total_samples else 0.0
            ranking.append(
                {
                    "brand": comp_name,
                    "is_competitor": True,
                    "share_of_voice": round(sov, 1),
                    "avg_position": None,
                    "mentions": comp_count,
                    "trend": 0.0,
                }
            )

        ranking.sort(key=lambda x: (x["share_of_voice"], x["mentions"]), reverse=True)
        for idx, item in enumerate(ranking):
            item["rank"] = idx + 1

        return jsonify(ranking)
    except Exception as exc:
        print(f"[api] Error ranking: {exc}")
        return jsonify({"error": str(exc)}), 500


@app.route("/api/top-prompts", methods=["GET"])
def get_top_prompts():
    """Obtiene los prompts con mejor desempeño real calculado desde tracking_results."""
    try:
        queries = storage.list_queries()
        query_names = {q["id"]: q.get("name", "") for q in queries}
        results = storage.get_recent_results(limit=1000)

        prompt_stats: Dict[Tuple[str, str], Dict[str, Any]] = {}

        for r in results:
            q_text = (r.get("question_text") or r.get("prompt_text") or "").strip()
            qid = str(r.get("query_id", ""))
            if not q_text:
                continue

            entry = prompt_stats.setdefault(
                (qid, q_text),
                {"frequency": 0, "vis_values": [], "positions": []},
            )
            entry["frequency"] += 1
            entry["vis_values"].append(float(r.get("visibility") or 0.0))
            if r.get("position") is not None:
                entry["positions"].append(float(r["position"]))

        prompts_list: List[Dict[str, Any]] = []
        for (qid, q_text), st in prompt_stats.items():
            avg_vis = sum(st["vis_values"]) / len(st["vis_values"]) if st["vis_values"] else 0.0
            avg_rank = (
                round(sum(st["positions"]) / len(st["positions"]), 1)
                if st["positions"]
                else None
            )
            prompts_list.append(
                {
                    "text": q_text,
                    "query_id": qid,
                    "query_name": query_names.get(qid, ""),
                    "frequency": st["frequency"],
                    "avg_visibility": round(avg_vis, 1),
                    "avg_rank": avg_rank,
                }
            )

        prompts_list.sort(
            key=lambda x: (x["avg_visibility"], x["frequency"]), reverse=True
        )
        return jsonify(prompts_list[:10])
    except Exception as exc:
        print(f"[api] Error top prompts: {exc}")
        return jsonify({"error": str(exc)}), 500


@app.route("/api/reports", methods=["GET"])
def get_reports():
    """Agrega resultados para la vista de reportes con cambio 24h."""
    try:
        days = _safe_days_param(30)
        queries = storage.list_queries()
        query_names = {q["id"]: q.get("name", "") for q in queries}
        results = storage.get_recent_results(limit=2000, days=days)

        now = datetime.now(timezone.utc)
        cutoff_24h = now - timedelta(hours=24)

        groups: Dict[Tuple[str, str, str, str], Dict[str, Any]] = {}

        for r in results:
            qid = str(r.get("query_id", ""))
            kw = r.get("keyword", "")
            lang = r.get("language") or "Español"
            model_id = r.get("model_id", "")
            key = (qid, kw, lang, model_id)

            g = groups.setdefault(
                key,
                {
                    "vis_values": [],
                    "positions": [],
                    "mentions": 0,
                    "recent_24h_pos": [],
                    "prev_pos": [],
                    "last_dt": None,
                    "last_iso": None,
                },
            )

            vis = float(r.get("visibility") or 0.0)
            g["vis_values"].append(vis)
            if vis > 0:
                g["mentions"] += 1

            pos = r.get("position")
            dt = _parse_iso(r.get("tracked_at"))
            if pos is not None:
                pos_f = float(pos)
                g["positions"].append(pos_f)
                if dt and dt >= cutoff_24h:
                    g["recent_24h_pos"].append(pos_f)
                else:
                    g["prev_pos"].append(pos_f)

            if dt and (g["last_dt"] is None or dt > g["last_dt"]):
                g["last_dt"] = dt
                g["last_iso"] = r.get("tracked_at")

        rows: List[Dict[str, Any]] = []
        for (qid, kw, lang, model_id), g in groups.items():
            avg_vis = (
                round(sum(g["vis_values"]) / len(g["vis_values"]), 1)
                if g["vis_values"]
                else 0.0
            )
            avg_pos = (
                round(sum(g["positions"]) / len(g["positions"]), 1)
                if g["positions"]
                else None
            )

            change_24h: Optional[float] = None
            if g["recent_24h_pos"] and g["prev_pos"]:
                recent_avg = sum(g["recent_24h_pos"]) / len(g["recent_24h_pos"])
                prev_avg = sum(g["prev_pos"]) / len(g["prev_pos"])
                # Positivo = mejora (bajó el número de párrafo, p. ej. de 4 a 2 => +2)
                change_24h = round(prev_avg - recent_avg, 1)

            rows.append(
                {
                    "keyword": kw,
                    "query_id": qid,
                    "query_name": query_names.get(qid, ""),
                    "language": lang,
                    "model_id": model_id,
                    "model_name": MODEL_NAME_MAP.get(model_id, model_id),
                    "avg_position": avg_pos,
                    "change_24h": change_24h,
                    "avg_visibility": avg_vis,
                    "mentions": g["mentions"],
                    "last_tracked_at": g["last_iso"],
                }
            )

        rows.sort(
            key=lambda x: (x["avg_visibility"], x["mentions"]), reverse=True
        )
        return jsonify({"rows": rows})
    except Exception as exc:
        print(f"[api] Error reports: {exc}")
        return jsonify({"error": str(exc)}), 500


if __name__ == "__main__":
    app.run(debug=True, port=5000)
