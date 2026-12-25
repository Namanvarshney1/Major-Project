"""
LangGraph Workflow Nodes
Implements the discrete workflow nodes for question generation, answer evaluation,
and whole-interview debrief using centralized AI services without fabricated data.
"""
from typing import Dict, Any, List

from app.core.logging import logger
from app.ai.workflow.state import InterviewState
from app.ai.question_generator import generate_questions_for_interview
from app.services.groq_evaluation_service import groq_evaluation_service


async def validate_interview(state: InterviewState) -> Dict[str, Any]:
    """Node 1: Validates session state and action parameters."""
    action_type = state.get("action_type", "generate_question")
    interview_id = state.get("interview_id")
    user_id = state.get("user_id")

    if action_type in ("generate_batch", "whole_debrief"):
        if action_type == "whole_debrief" and not state.get("transcript_questions"):
            return {"is_valid": False, "error": "Missing transcript_questions for whole_debrief"}
        return {"is_valid": True, "action_type": action_type}

    if not interview_id or not user_id:
        return {"is_valid": False, "error": "Missing interview_id or user_id"}

    return {"is_valid": True, "action_type": action_type}


async def load_relevant_context(state: InterviewState) -> Dict[str, Any]:
    """Node 2: Determines topic and context without loading excess history."""
    selected_topics = state.get("selected_topics") or ["System Architecture"]
    current_idx = state.get("current_question_index", 0)
    topic = selected_topics[current_idx % len(selected_topics)]
    return {"current_topic": topic}


async def generate_question(state: InterviewState) -> Dict[str, Any]:
    """Node 3: Generates next interview question via centralized question generator."""
    topic = state.get("current_topic", "System Architecture")
    job_role = state.get("job_role", "Software Engineer")
    difficulty = state.get("difficulty", "senior")
    interview_type = state.get("interview_type", "technical")
    q_index = state.get("current_question_index", 0)

    questions = await generate_questions_for_interview(
        job_role=job_role,
        round_type=interview_type,
        difficulty=difficulty,
        selected_topics=[topic],
        total_questions=1,
    )
    if not questions:
        return {"error": "Question generation returned no questions"}

    q = dict(questions[0])
    q["order"] = q_index + 1
    return {"current_question": q}


async def generate_batch_questions(state: InterviewState) -> Dict[str, Any]:
    """Node 3b: Generates a complete batch of interview questions via centralized generator."""
    job_role = state.get("job_role", "Software Engineer")
    interview_type = state.get("interview_type", "technical")
    difficulty = state.get("difficulty", "senior")
    selected_topics = state.get("selected_topics") or []
    total_q = state.get("total_questions", 5)

    questions = await generate_questions_for_interview(
        job_role=job_role,
        round_type=interview_type,
        difficulty=difficulty,
        selected_topics=selected_topics,
        total_questions=total_q,
    )
    return {
        "generated_questions": questions,
        "next_action": "wait_for_answer",
    }


async def validate_question(state: InterviewState) -> Dict[str, Any]:
    """Node 4: Validates structured question output."""
    question = state.get("current_question")
    if not question or not question.get("question_text"):
        return {"error": "Question validation failed"}
    return {"next_action": "wait_for_answer"}


async def evaluate_answer(state: InterviewState) -> Dict[str, Any]:
    """Node 5: Evaluates submitted candidate answer via centralized GroqEvaluationService."""
    question = state.get("current_question") or {}
    candidate_answer = state.get("candidate_answer") or ""
    job_role = state.get("job_role", "Software Engineer")
    difficulty = state.get("difficulty", "senior")
    round_type = state.get("interview_type", "technical")

    eval_result = await groq_evaluation_service.evaluate_answer(
        question=question,
        answer_text=candidate_answer,
        job_role=job_role,
        round_type=round_type,
        difficulty=difficulty,
    )
    return {
        "current_evaluation": eval_result,
        "evaluation_source": eval_result.get("evaluation_source", "offline_fallback"),
        "is_fallback": bool(eval_result.get("is_fallback", False)),
    }


async def validate_evaluation(state: InterviewState) -> Dict[str, Any]:
    """Node 6: Validates evaluation score ranges and integrity without fabricating missing values."""
    eval_data = state.get("current_evaluation")
    if not eval_data:
        return {"error": "Evaluation validation failed: no evaluation returned"}

    validated = dict(eval_data)
    for key in ["technical_accuracy", "relevance", "completeness", "clarity", "overall_score"]:
        if key in validated and validated[key] is not None:
            validated[key] = max(0.0, min(100.0, round(float(validated[key]), 1)))
        else:
            validated[key] = 0.0

    return {"current_evaluation": validated}


async def persist_evaluation(state: InterviewState) -> Dict[str, Any]:
    """Node 7: Records persistence status honestly (persistence is owned by backend DB layer)."""
    return {
        "xp_awarded": 0,
        "is_persisted": False,
    }


async def select_next_action(state: InterviewState) -> Dict[str, Any]:
    """Node 8: Evaluates if more questions remain in the interview session."""
    current_idx = state.get("current_question_index", 0)
    total_q = state.get("total_questions", 5)

    if current_idx + 1 >= total_q:
        return {"next_action": "finalize"}
    return {"next_action": "generate_next"}


async def generate_final_report(state: InterviewState) -> Dict[str, Any]:
    """Node 9: Synthesizes final report strictly from actual evaluation data (no fabricated scores)."""
    eval_history: List[Dict[str, Any]] = list(state.get("evaluation_history") or [])
    current_eval = state.get("current_evaluation")
    if current_eval and not eval_history:
        eval_history = [current_eval]

    total_q = state.get("total_questions") or len(eval_history) or 1
    scores = [float(e.get("overall_score", 0.0)) for e in eval_history]
    # Unanswered/missing questions contribute 0 to the arithmetic mean
    overall_score = round(sum(scores) / max(1, total_q), 1)

    topic_scores: Dict[str, List[float]] = {}
    current_q = state.get("current_question") or {}
    for e in eval_history:
        topic = e.get("topic") or current_q.get("topic") or "General"
        topic_scores.setdefault(topic, []).append(float(e.get("overall_score", 0.0)))

    sorted_topics = sorted(
        ((t, sum(vals) / len(vals)) for t, vals in topic_scores.items()),
        key=lambda x: x[1],
        reverse=True,
    )
    strongest_topics = [t for t, avg in sorted_topics if avg >= 60.0][:2]
    weakest_topics = [t for t, avg in reversed(sorted_topics) if avg < 75.0][:2]

    recommendations: List[str] = []
    for e in eval_history:
        sugg = (e.get("improvement_suggestion") or "").strip()
        if sugg and sugg not in recommendations:
            recommendations.append(sugg)

    report = {
        "overall_score": overall_score,
        "strongest_topics": strongest_topics,
        "weakest_topics": weakest_topics,
        "recommendations": recommendations[:5],
        "evaluation_source": state.get("evaluation_source", "offline_fallback"),
        "is_fallback": bool(state.get("is_fallback", False)),
    }
    return {"final_report": report}


async def whole_debrief(state: InterviewState) -> Dict[str, Any]:
    """Node 9b: Executes whole-interview debrief via centralized GroqEvaluationService."""
    interview = state.get("interview_payload") or {}
    questions = state.get("transcript_questions") or []
    answers = state.get("transcript_answers") or []

    report = await groq_evaluation_service.evaluate_whole_interview(
        interview=interview,
        questions=questions,
        answers=answers,
    )
    return {
        "final_report": report,
        "evaluation_source": report.get("evaluation_source", "offline_fallback"),
        "is_fallback": bool(report.get("is_fallback", False)),
        "next_action": "finalize",
    }


async def finalize_session(state: InterviewState) -> Dict[str, Any]:
    """Node 10: Marks workflow session completion."""
    report = state.get("final_report") or {}
    logger.info(
        f"Finalized workflow session {state.get('interview_id')} with score {report.get('overall_score')}"
    )
    return {"session_completed": True}
