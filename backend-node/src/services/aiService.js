import { config } from '../config.js';
import { validateScore } from '../utils/interviewHelpers.js';

export class PythonAiServiceClient {
  constructor() {
    this.baseUrl = config.pythonAiServiceUrl.replace(/\/$/, '');
    this.secret = config.internalServiceSecret;
  }

  _normalizeQuestions(rawQuestions, params) {
    const requested = Math.max(1, Math.min(10, Number(params.total_questions) || 5));
    const topics = Array.isArray(params.topics) && params.topics.length > 0
      ? params.topics
      : ['System Architecture', 'Problem Solving'];

    const normalized = [];
    const seenTexts = new Set();

    if (Array.isArray(rawQuestions)) {
      for (const item of rawQuestions) {
        if (normalized.length >= requested) break;
        const text = typeof item?.question_text === 'string' ? item.question_text.trim() : '';
        if (text.length < 10) continue;
        const normKey = text.toLowerCase();
        if (seenTexts.has(normKey)) continue;
        seenTexts.add(normKey);

        const order = normalized.length + 1;
        normalized.push({
          order,
          topic: typeof item.topic === 'string' && item.topic.trim()
            ? item.topic.trim()
            : topics[(order - 1) % topics.length],
          difficulty: item.difficulty || params.difficulty || 'senior',
          question_text: text,
          expected_concepts: Array.isArray(item.expected_concepts) && item.expected_concepts.length > 0
            ? item.expected_concepts.filter((c) => typeof c === 'string' && c.trim())
            : [`Core concepts of ${topics[(order - 1) % topics.length]}`],
          evaluation_rubric: typeof item.evaluation_rubric === 'string' && item.evaluation_rubric.trim()
            ? item.evaluation_rubric.trim()
            : `Assess practical understanding of ${topics[(order - 1) % topics.length]}.`,
        });
      }
    }

    // Pad gracefully if AI service returned fewer than requested questions
    if (normalized.length < requested) {
      const fillers = this.fallbackGenerateQuestions({ ...params, total_questions: requested });
      for (const filler of fillers) {
        if (normalized.length >= requested) break;
        const normKey = filler.question_text.toLowerCase();
        if (seenTexts.has(normKey)) continue;
        seenTexts.add(normKey);
        normalized.push({
          ...filler,
          order: normalized.length + 1,
        });
      }
    }

    // Ensure exact ordering 1..requested
    return normalized.slice(0, requested).map((q, idx) => ({ ...q, order: idx + 1 }));
  }

  _normalizeSingleEvaluation(rawEval) {
    if (!rawEval || typeof rawEval !== 'object') {
      throw new Error('Malformed AI evaluation response: expected JSON object.');
    }

    const correctness = validateScore(rawEval.correctness_score ?? rawEval.technical_accuracy);
    const relevance = validateScore(rawEval.relevance_score ?? rawEval.relevance);
    const completeness = validateScore(rawEval.completeness_score ?? rawEval.completeness);
    const clarity = validateScore(rawEval.reasoning_score ?? rawEval.clarity);
    const overall = validateScore(rawEval.overall_score ?? rawEval.score);

    if (
      correctness === null ||
      relevance === null ||
      completeness === null ||
      clarity === null ||
      overall === null
    ) {
      throw new Error('Malformed AI evaluation response: missing or invalid numeric scores.');
    }

    return {
      correctness_score: correctness,
      technical_accuracy: correctness,
      relevance_score: relevance,
      relevance,
      completeness_score: completeness,
      completeness,
      reasoning_score: clarity,
      clarity,
      overall_score: overall,
      score: overall,
      is_relevant: typeof rawEval.is_relevant === 'boolean' ? rawEval.is_relevant : overall > 0,
      strengths: Array.isArray(rawEval.strengths) ? rawEval.strengths.filter(Boolean) : [],
      missing_concepts: Array.isArray(rawEval.missing_concepts) ? rawEval.missing_concepts.filter(Boolean) : [],
      feedback: typeof rawEval.feedback === 'string' ? rawEval.feedback : '',
      model_answer: typeof rawEval.model_answer === 'string'
        ? rawEval.model_answer
        : typeof rawEval.stronger_answer_example === 'string'
          ? rawEval.stronger_answer_example
          : '',
      improvement_suggestion: typeof rawEval.improvement_suggestion === 'string'
        ? rawEval.improvement_suggestion
        : '',
      evidence: Array.isArray(rawEval.evidence) ? rawEval.evidence.filter(Boolean) : [],
      evaluation_source: rawEval.evaluation_source || 'ai_service',
      is_fallback: Boolean(rawEval.is_fallback),
    };
  }

  async generateQuestions(params) {
    const url = `${this.baseUrl}/internal/ai/generate-questions`;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Secret': this.secret,
        },
        body: JSON.stringify({
          job_role: params.job_role,
          round_type: params.round_type || 'technical',
          difficulty: params.difficulty || 'mid',
          topics: params.topics,
          total_questions: params.total_questions,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        throw new Error(`Python AI service returned HTTP ${res.status}`);
      }
      const data = await res.json();
      if (!Array.isArray(data?.questions) || data.questions.length === 0) {
        throw new Error('Python AI service returned empty question list');
      }
      const normalized = this._normalizeQuestions(data.questions, params);
      return normalized.map((q) => ({ ...q, source: 'ai_service' }));
    } catch (err) {
      console.warn(`[AiService] Python AI generateQuestions call failed (${err.message}). Using deterministic fallback generator.`);
      return this.fallbackGenerateQuestions(params).map((q) => ({ ...q, source: 'offline_fallback' }));
    }
  }

  async evaluateAnswer(params) {
    const url = `${this.baseUrl}/internal/ai/evaluate-answer`;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Secret': this.secret,
        },
        body: JSON.stringify({
          question: params.question,
          candidate_answer: params.candidate_answer,
          job_role: params.job_role || 'Software Engineer',
          difficulty: params.difficulty || 'senior',
          round_type: params.round_type || 'technical',
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        throw new Error(`Python AI service returned HTTP ${res.status}`);
      }
      const data = await res.json();
      return this._normalizeSingleEvaluation({
        ...data,
        evaluation_source: 'ai_service',
        is_fallback: false,
      });
    } catch (err) {
      console.warn(`[AiService] Python AI evaluateAnswer call failed (${err.message}). Using fallback evaluation.`);
      return this._normalizeSingleEvaluation({
        ...this.fallbackEvaluateAnswer(params),
        evaluation_source: 'offline_fallback',
        is_fallback: true,
      });
    }
  }

  async evaluateWholeInterview(params) {
    const url = `${this.baseUrl}/internal/ai/whole-debrief`;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000);

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Secret': this.secret,
        },
        body: JSON.stringify({
          interview: params.interview,
          transcript: params.transcript,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        throw new Error(`Python AI service returned HTTP ${res.status}`);
      }
      const data = await res.json();
      if (!data || typeof data !== 'object' || validateScore(data.overall_score) === null) {
        throw new Error('Malformed whole-interview AI debrief payload.');
      }
      return {
        ...data,
        evaluation_source: 'ai_service',
        is_fallback: false,
        evaluation_status: 'completed',
      };
    } catch (err) {
      console.warn(`[AiService] Python AI evaluateWholeInterview call failed (${err.message}). Using fallback debrief.`);
      return {
        ...this.fallbackWholeDebrief(params),
        evaluation_source: 'offline_fallback',
        is_fallback: true,
        evaluation_status: 'completed',
      };
    }
  }

  fallbackGenerateQuestions(params) {
    const round = (params.round_type || 'technical').toLowerCase();
    const topics = Array.isArray(params.topics) && params.topics.length > 0
      ? params.topics
      : round === 'hr'
        ? ['Self-Introduction', 'Teamwork']
        : round === 'pi'
          ? ['Resume-Based Questions', 'Academic Projects']
          : round === 'managerial'
            ? ['Leadership', 'Decision-Making']
            : ['System Architecture', 'Algorithms'];

    const templatesByRound = {
      hr: [
        (t) => `How would you describe your approach to ${t} in a fast-paced team environment?`,
        (t) => `Can you share a concrete example where ${t} shaped the outcome of a project?`,
        (t) => `What challenges have you encountered with ${t}, and how did you handle them?`,
        (t) => `How do you seek feedback to keep improving in ${t}?`,
        (t) => `What values guide your decisions when dealing with ${t}?`,
        (t) => `How do you adapt your style of ${t} when working with diverse teammates?`,
        (t) => `Tell me about a time ${t} helped resolve tension on a deadline-driven project.`,
        (t) => `What would your peers highlight as your biggest strength in ${t}?`,
        (t) => `How do you balance personal goals with team expectations in ${t}?`,
        (t) => `Looking ahead, how do you want to grow your skills around ${t}?`,
      ],
      pi: [
        (t) => `Walk me through a real experience from your background related to ${t}.`,
        (t) => `What motivated your choices during your work involving ${t}?`,
        (t) => `What was the hardest obstacle you faced in ${t}, and what did you learn?`,
        (t) => `If you could revisit your work on ${t}, what would you do differently?`,
        (t) => `How did your experience with ${t} prepare you for this role?`,
        (t) => `Which achievement connected to ${t} are you most proud of and why?`,
        (t) => `What key takeaway from ${t} do you still apply today?`,
        (t) => `How do you stay motivated while tackling difficult problems in ${t}?`,
        (t) => `Describe a moment in ${t} where you had to learn something quickly.`,
        (t) => `How does ${t} connect to your long-term career direction?`,
      ],
      managerial: [
        (t) => `How do you approach ${t} when balancing delivery speed with quality?`,
        (t) => `Describe a high-stakes situation where you led ${t} under uncertainty.`,
        (t) => `How do you align stakeholders with conflicting priorities during ${t}?`,
        (t) => `What signals tell you when ${t} is going off track, and how do you intervene?`,
        (t) => `How do you delegate ownership while maintaining accountability in ${t}?`,
        (t) => `Share how you handle trade-offs between short-term wins and long-term goals in ${t}.`,
        (t) => `How do you coach a team member who is struggling with ${t}?`,
        (t) => `What framework or metrics do you rely on to evaluate success in ${t}?`,
        (t) => `How do you maintain team morale and focus during difficult ${t} decisions?`,
        (t) => `How would you structure the first 30 days to improve ${t} on a new team?`,
      ],
      technical: [
        (t) => `What is the core purpose of ${t}, and how does it work under the hood?`,
        (t) => `What are the main performance trade-offs you consider when applying ${t}?`,
        (t) => `How do you handle failures, retries, or errors when working with ${t}?`,
        (t) => `How do you prevent data loss or race conditions when designing around ${t}?`,
        (t) => `Can you explain a practical production scenario where you would choose ${t}?`,
        (t) => `How would you test and validate correctness for a system built with ${t}?`,
        (t) => `What bottlenecks commonly appear as ${t} scales, and how do you mitigate them?`,
        (t) => `Which metrics and alerts would you monitor to keep ${t} healthy in production?`,
        (t) => `How does ${t} interact with security, access control, or reliability guarantees?`,
        (t) => `When would you deliberately avoid using ${t}, and what alternative would you pick?`,
      ],
    };

    const templates = templatesByRound[round] || templatesByRound.technical;
    const count = Math.max(1, Math.min(10, Number(params.total_questions) || 5));
    const questions = [];

    for (let i = 0; i < count; i++) {
      const topic = topics[i % topics.length];
      const template = templates[i % templates.length];
      questions.push({
        order: i + 1,
        topic,
        difficulty: params.difficulty || 'senior',
        question_text: template(topic),
        expected_concepts: round === 'technical'
          ? [`Foundations of ${topic}`, 'Performance & Scaling', 'Reliability & Error Handling']
          : [`Clear context on ${topic}`, 'Concrete action taken', 'Measurable outcome or learning'],
        evaluation_rubric: round === 'technical'
          ? `Assess clear practical understanding of ${topic} and direct explanation of trade-offs.`
          : `Assess structured storytelling, self-awareness, and clear examples for ${topic}.`,
      });
    }
    return questions;
  }

  fallbackEvaluateAnswer(params) {
    const text = (params.candidate_answer || '').trim();
    const words = text ? text.split(/\s+/).length : 0;
    const isBlank = text.length < 4;
    const topic = (params.question && params.question.topic) || 'the topic';
    const expected = Array.isArray(params.question?.expected_concepts)
      ? params.question.expected_concepts
      : [];

    const conceptsHit = isBlank
      ? []
      : expected.filter((c) =>
          String(c)
            .split(/\s+/)
            .some((w) => w.length > 3 && text.toLowerCase().includes(w.toLowerCase()))
        );
    const conceptRatio = expected.length > 0 ? conceptsHit.length / expected.length : 0.4;

    const correctness = isBlank ? 0 : Math.min(92, Math.max(45, Math.round(52 + Math.min(words / 4, 24) + conceptRatio * 16)));
    const relevance = isBlank ? 0 : Math.min(94, Math.max(50, Math.round(58 + Math.min(words / 5, 22) + conceptRatio * 14)));
    const completeness = isBlank ? 0 : Math.min(90, Math.max(40, Math.round(45 + Math.min(words / 5, 20) + conceptRatio * 25)));
    const clarity = isBlank ? 0 : Math.min(90, Math.max(48, Math.round(55 + Math.min(words / 4, 25))));
    const overall = isBlank ? 0 : Math.round((correctness * 0.35 + relevance * 0.25 + completeness * 0.25 + clarity * 0.15) * 10) / 10;

    const missingConcepts = isBlank
      ? (expected.length > 0 ? expected : [`Foundational principles of ${topic}`])
      : expected.filter((c) => !conceptsHit.includes(c));

    return {
      correctness_score: correctness,
      relevance_score: relevance,
      completeness_score: completeness,
      reasoning_score: clarity,
      overall_score: overall,
      is_relevant: !isBlank,
      strengths: isBlank
        ? []
        : [
            `Addressed ${topic} directly (${words} words submitted).`,
            ...(conceptsHit.length > 0 ? [`Covered relevant concepts: ${conceptsHit.slice(0, 3).join(', ')}.`] : []),
          ],
      missing_concepts: missingConcepts.length > 0
        ? missingConcepts
        : ['Specific edge-case handling and measurable trade-offs'],
      feedback: isBlank
        ? 'No substantive answer was provided.'
        : `Offline calibrated assessment for ${topic}: score ${overall}/100 based on response structure and expected concept coverage. Configure the live Python AI service for deeper semantic evaluation.`,
      model_answer: `A thorough response on ${topic} should define core mechanics, cover ${expected.length > 0 ? expected.join(', ') : 'key concepts and trade-offs'}, and explain concrete failure modes or examples.`,
      improvement_suggestion: missingConcepts.length > 0
        ? `Explicitly cover: ${missingConcepts.slice(0, 2).join(', ')}.`
        : 'Include concrete production metrics, trade-offs, and edge-case mitigation.',
      evidence: isBlank ? [] : [text.slice(0, 120)],
    };
  }

  fallbackWholeDebrief(params) {
    const transcript = Array.isArray(params.transcript) ? params.transcript : [];
    const total = transcript.length || 0;
    const jobRole = params.interview?.job_role || 'Software Engineer';
    const roundType = (params.interview?.round_type || 'technical').toLowerCase();
    const difficulty = params.interview?.difficulty || 'senior';

    let answeredCount = 0;
    let skippedCount = 0;
    let unansweredCount = 0;

    const detailed_questions = transcript.map((item, idx) => {
      const status = (item.status || '').toLowerCase();
      const ansText = (item.candidate_answer || '').trim();
      const isSkipped = status === 'skipped';
      const hasAnswer = !isSkipped && ansText.length >= 4;

      let qStatus = 'unanswered';
      if (isSkipped) {
        skippedCount += 1;
        qStatus = 'skipped';
      } else if (hasAnswer) {
        answeredCount += 1;
        qStatus = 'evaluated';
      } else {
        unansweredCount += 1;
        qStatus = 'unanswered';
      }

      const evalRes = hasAnswer
        ? this.fallbackEvaluateAnswer({
            question: {
              topic: item.topic,
              question_text: item.question_text,
              expected_concepts: item.expected_concepts || [],
            },
            candidate_answer: ansText,
            job_role: jobRole,
            round_type: roundType,
            difficulty,
          })
        : {
            overall_score: 0,
            correctness_score: 0,
            relevance_score: 0,
            completeness_score: 0,
            reasoning_score: 0,
            strengths: [],
            missing_concepts: item.expected_concepts?.length
              ? item.expected_concepts
              : [`No response provided for ${item.topic || 'this question'}.`],
            feedback: isSkipped ? 'Question was skipped by the candidate.' : 'No answer was submitted for this question.',
            improvement_suggestion: `Prepare a structured answer covering core principles of ${item.topic || 'this topic'}.`,
            model_answer: `A complete answer for ${item.topic || 'this topic'} should address: ${(item.expected_concepts || ['core concepts', 'practical trade-offs', 'real-world examples']).join(', ')}.`,
          };

      return {
        question_id: item.question_id || `q_${idx + 1}`,
        order: item.order || idx + 1,
        question_text: item.question_text || `Question ${idx + 1}`,
        topic: item.topic || 'General',
        status: qStatus,
        candidate_answer: hasAnswer ? ansText : '',
        score: evalRes.overall_score,
        overall_score: evalRes.overall_score,
        technical_accuracy: evalRes.correctness_score,
        relevance: evalRes.relevance_score,
        completeness: evalRes.completeness_score,
        clarity: evalRes.reasoning_score,
        what_went_well: evalRes.strengths,
        what_was_missing: evalRes.missing_concepts,
        improvement_suggestion: evalRes.improvement_suggestion,
        feedback: evalRes.feedback,
        stronger_answer_example: evalRes.model_answer,
        model_answer: evalRes.model_answer,
      };
    });

    const avgScore = total > 0
      ? Math.round((detailed_questions.reduce((acc, q) => acc + q.score, 0) / total) * 10) / 10
      : 0;

    const topicMap = new Map();
    for (const q of detailed_questions) {
      if (!topicMap.has(q.topic)) topicMap.set(q.topic, []);
      topicMap.get(q.topic).push(q.score);
    }
    const sortedTopics = Array.from(topicMap.entries())
      .map(([topic, scores]) => ({
        topic,
        avg: scores.reduce((a, b) => a + b, 0) / scores.length,
      }))
      .sort((a, b) => b.avg - a.avg);

    const strongest = sortedTopics.slice(0, 2).map((t) => t.topic);
    const weakest = sortedTopics.slice(-2).map((t) => t.topic);

    const strengths = [];
    const areasForImprovement = [];
    for (const q of detailed_questions) {
      for (const s of q.what_went_well) {
        if (!strengths.includes(s) && strengths.length < 4) strengths.push(s);
      }
      for (const g of q.what_was_missing) {
        if (!areasForImprovement.includes(g) && areasForImprovement.length < 4) areasForImprovement.push(g);
      }
    }

    const readinessLevel = avgScore >= 85
      ? 'Exceeds Bar'
      : avgScore >= 70
        ? 'Interview Ready'
        : avgScore >= 50
          ? 'Developing'
          : 'Needs Reinforcement';

    return {
      overall_score: avgScore,
      total_questions: total,
      answered_questions: answeredCount,
      skipped_questions: skippedCount,
      unanswered_questions: unansweredCount,
      strongest_topics: strongest,
      weakest_topics: weakest,
      strengths,
      areas_for_improvement: areasForImprovement,
      recommendations: weakest.length > 0
        ? [`Focus revision on ${weakest[0]} with concrete examples and trade-offs.`]
        : [],
      performance_summary: `Candidate answered ${answeredCount} of ${total} questions (${skippedCount} skipped, ${unansweredCount} unanswered) with a composite score of ${avgScore}/100 (calibrated offline evaluation).`,
      score_explanation: `Composite score (${avgScore}/100) is the arithmetic mean across all ${total} configured questions (answered questions scored on 4 dimensions; skipped/unanswered questions scored 0).`,
      round_specific_assessment: {
        round_type: roundType,
        summary: `Offline calibrated dimension breakdown for ${roundType.toUpperCase()} round.`,
        dimension_1: { name: 'Technical Accuracy', score: Math.round(detailed_questions.reduce((a, q) => a + q.technical_accuracy, 0) / Math.max(1, total)), description: 'Factual precision and depth of core concepts.' },
        dimension_2: { name: 'Relevance', score: Math.round(detailed_questions.reduce((a, q) => a + q.relevance, 0) / Math.max(1, total)), description: 'Direct alignment with the asked interview prompt.' },
        dimension_3: { name: 'Completeness', score: Math.round(detailed_questions.reduce((a, q) => a + q.completeness, 0) / Math.max(1, total)), description: 'Coverage of expected concepts and edge cases.' },
        dimension_4: { name: 'Clarity & Structure', score: Math.round(detailed_questions.reduce((a, q) => a + q.clarity, 0) / Math.max(1, total)), description: 'Conciseness, logical flow, and articulation.' },
      },
      actionable_improvement_plan: {
        priority_topics_to_revise: weakest,
        skills_to_practice: weakest.map((t) => `Structure concise answers with concrete examples for ${t}.`),
        suggested_exercises: weakest.map((t) => `Run a focused mock session on ${t}.`),
        next_step_plan: weakest.length > 0
          ? `Revise ${weakest.join(' and ')} and retake a ${difficulty} ${jobRole} mock to verify improvement.`
          : 'Continue practising across higher difficulty levels.',
      },
      readiness_assessment: {
        readiness_level: readinessLevel,
        reasoning: `Based on a composite mean of ${avgScore}/100 across ${total} questions for ${difficulty.toUpperCase()} ${jobRole}.`,
      },
      detailed_questions,
      xp_earned: Math.round(avgScore * Math.max(1, answeredCount) * 1.5),
    };
  }
}

export const aiServiceClient = new PythonAiServiceClient();
