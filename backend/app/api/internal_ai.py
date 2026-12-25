"""
PrepPulse Internal AI Microservice Endpoints
Exposes LangGraph-orchestrated AI question generation, single answer evaluation,
and whole interview debrief strictly to the Node.js application backend,
protected by fail-closed service-to-service authentication.
"""
import hmac
from typing import Dict, Any, List, Optional
from fastapi import APIRouter, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.logging import logger
from app.ai.workflow.graph import interview_workflow_app

router = APIRouter(prefix="/internal/ai", tags=["Internal AI Service"])


def verify_internal_secret(x_internal_secret: Optional[str] = Header(None, alias="X-Internal-Secret")):
    expected = (settings.INTERNAL_SERVICE_SECRET or "").strip()
    if not expected:
        logger.error("INTERNAL_SERVICE_SECRET is not configured. Rejecting internal AI request.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Internal AI service secret is not configured.",
        )
    if not x_internal_secret or not hmac.compare_digest(x_internal_secret, expected):
        logger.warning("Unauthorized internal AI service access attempt.")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Invalid or missing X-Internal-Secret header.",
        )


class GenerateQuestionsRequest(BaseModel):
    job_role: str = Field(..., min_length=1, max_length=120)
    round_type: str = Field(default="technical", max_length=40)
    difficulty: str = Field(default="mid", max_length=40)
    topics: List[str] = Field(..., max_length=20)
    total_questions: int = Field(default=5, ge=1, le=10)


class EvaluateAnswerRequest(BaseModel):
    question: Dict[str, Any]
    candidate_answer: str = Field(..., max_length=25000)
    job_role: str = Field(default="Senior Software Engineer", max_length=120)
    difficulty: str = Field(default="mid", max_length=40)
    round_type: str = Field(default="technical", max_length=40)


class WholeDebriefRequest(BaseModel):
    interview: Dict[str, Any]
    transcript: List[Dict[str, Any]] = Field(..., min_length=1, max_length=20)


@router.get("/health")
async def internal_health():
    """Health check for Python AI microservice."""
    return {
        "status": "healthy",
        "service": "preppulse-python-ai-microservice",
        "model": settings.GROQ_MODEL,
        "groq_configured": bool(settings.GROQ_API_KEY),
        "langgraph_integrated": True,
    }


@router.post("/generate-questions")
async def internal_generate_questions(
    req: GenerateQuestionsRequest,
    x_internal_secret: Optional[str] = Header(None, alias="X-Internal-Secret"),
):
    verify_internal_secret(x_internal_secret)
    result = await interview_workflow_app.ainvoke({
        "action_type": "generate_batch",
        "job_role": req.job_role,
        "interview_type": req.round_type,
        "difficulty": req.difficulty,
        "selected_topics": req.topics,
        "total_questions": req.total_questions,
    })
    if result.get("error"):
        raise HTTPException(status_code=500, detail=result["error"])
    questions = result.get("generated_questions") or []
    return {"questions": questions, "count": len(questions)}


@router.post("/evaluate-answer")
async def internal_evaluate_answer(
    req: EvaluateAnswerRequest,
    x_internal_secret: Optional[str] = Header(None, alias="X-Internal-Secret"),
):
    verify_internal_secret(x_internal_secret)
    result = await interview_workflow_app.ainvoke({
        "action_type": "evaluate_answer",
        "interview_id": str(req.question.get("interview_id") or "internal_eval"),
        "user_id": str(req.question.get("user_id") or "internal_user"),
        "job_role": req.job_role,
        "difficulty": req.difficulty,
        "interview_type": req.round_type,
        "current_question": req.question,
        "candidate_answer": req.candidate_answer,
        "current_question_index": 0,
        "total_questions": 2,
    })
    if result.get("error"):
        raise HTTPException(status_code=500, detail=result["error"])
    return result.get("current_evaluation") or {}


@router.post("/whole-debrief")
async def internal_whole_debrief(
    req: WholeDebriefRequest,
    x_internal_secret: Optional[str] = Header(None, alias="X-Internal-Secret"),
):
    verify_internal_secret(x_internal_secret)
    questions = []
    answers = []
    for idx, item in enumerate(req.transcript, start=1):
        q_id = str(item.get("question_id") or f"q_{idx}")
        questions.append({
            "id": q_id,
            "order": item.get("order") or idx,
            "topic": item.get("topic") or "General",
            "difficulty": item.get("difficulty") or req.interview.get("difficulty", "mid"),
            "question_text": item.get("question_text") or "",
            "expected_concepts": item.get("expected_concepts") or [],
            "evaluation_rubric": item.get("evaluation_rubric") or "",
        })
        item_status = (item.get("status") or "").lower()
        ans_text = item.get("candidate_answer") or ""
        if item_status == "skipped":
            answers.append({
                "question_id": q_id,
                "answer_text": "",
                "status": "skipped",
                "time_spent_seconds": item.get("time_spent_seconds") or 0,
            })
        elif ans_text.strip():
            answers.append({
                "question_id": q_id,
                "answer_text": ans_text[:25000],
                "status": item_status or "submitted",
                "time_spent_seconds": item.get("time_spent_seconds") or 0,
            })

    result = await interview_workflow_app.ainvoke({
        "action_type": "whole_debrief",
        "interview_id": str(req.interview.get("id") or req.interview.get("_id") or "internal_debrief"),
        "user_id": str(req.interview.get("user_id") or "internal_user"),
        "interview_payload": req.interview,
        "transcript_questions": questions,
        "transcript_answers": answers,
    })
    if result.get("error"):
        raise HTTPException(status_code=500, detail=result["error"])
    return result.get("final_report") or {}
