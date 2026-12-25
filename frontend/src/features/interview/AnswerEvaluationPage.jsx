import React, { useEffect, useState } from 'react';
import { useSearchParams, useParams, useNavigate, Link } from 'react-router-dom';
import { api } from '../../lib/api';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  AlertTriangle,
  Brain,
  ChevronDown,
  Copy,
  CheckCheck,
  Terminal,
  Info,
  Clock
} from 'lucide-react';

export const AnswerEvaluationPage = () => {
  const params = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const interviewId = params.id || searchParams.get('interview_id') || searchParams.get('id');
  const questionId = params.questionId || searchParams.get('question_id') || searchParams.get('questionId');

  const [evaluation, setEvaluation] = useState(null);
  const [interview, setInterview] = useState(null);
  const [modelAnswerOpen, setModelAnswerOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const loadEval = async () => {
      if (!interviewId || !questionId) {
        setError('Missing interview or question identifiers.');
        setLoading(false);
        return;
      }
      try {
        setLoading(true);
        setError(null);
        const [evalData, sessionData] = await Promise.all([
          api.interviews.getEvaluation(interviewId, questionId),
          api.interviews.getById(interviewId),
        ]);
        setEvaluation(evalData);
        setInterview(sessionData);
      } catch (err) {
        setError(err.message || 'Failed to load evaluation.');
      } finally {
        setLoading(false);
      }
    };
    loadEval();
  }, [interviewId, questionId]);

  const copyModelAnswer = () => {
    if (!evaluation?.model_answer) return;
    navigator.clipboard?.writeText(evaluation.model_answer);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleNextStep = () => {
    if (!interview) {
      navigate('/dashboard');
      return;
    }
    if (interview.status === 'completed' || interview.status === 'expired') {
      navigate(`/interview/${interview.id}/report`);
    } else {
      navigate(`/interview/${interview.id}`);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-[#1b1c17] border-t-[#c6f26a] animate-spin"></div>
        <span className="font-mono text-xs text-[#767871] uppercase tracking-wider">
          Loading Evaluation Matrix...
        </span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-8 text-center flex flex-col items-center gap-4 max-w-lg mx-auto">
        <AlertTriangle className="w-10 h-10 text-[#ba1a1a]" />
        <span className="text-[#ba1a1a] text-sm font-semibold">{error}</span>
        <Link to="/dashboard" className="text-xs text-[#1b1c17] underline">Return to Dashboard</Link>
      </div>
    );
  }

  if (!evaluation) {
    return (
      <div className="p-8 text-center flex flex-col items-center gap-4 max-w-lg mx-auto">
        <Clock className="w-10 h-10 text-[#767871]" />
        <h2 className="text-lg font-bold text-[#1b1c17]">Evaluation Not Available Yet</h2>
        <p className="text-xs text-[#454742] font-mono">
          This question has not been submitted or evaluated yet. Return to the interview arena to submit an answer.
        </p>
        <div className="flex gap-3">
          {interviewId && (
            <button
              type="button"
              onClick={handleNextStep}
              className="px-4 py-2 bg-[#1b1c17] text-[#c6f26a] rounded-lg text-xs font-mono font-bold cursor-pointer"
            >
              {interview?.status === 'completed' ? 'View Final Report' : 'Return to Arena'}
            </button>
          )}
          <Link to="/dashboard" className="px-4 py-2 border border-[#c6c7c0] rounded-lg text-xs text-[#1b1c17]">
            Dashboard
          </Link>
        </div>
      </div>
    );
  }

  const isSkipped = Boolean(evaluation.is_skipped || evaluation.question_status === 'skipped');
  const hasOverall = typeof evaluation.overall_score === 'number' && Number.isFinite(evaluation.overall_score);
  const overall = hasOverall ? Math.round(evaluation.overall_score * 10) / 10 : null;
  const ratingBadge = isSkipped
    ? 'Skipped'
    : overall === null
      ? 'Unavailable'
      : overall >= 85
        ? 'Exceeds Bar'
        : overall >= 70
          ? 'Meets Bar'
          : 'Needs Reinforcement';

  const metrics = [
    { key: 'technical_accuracy', label: 'Technical Accuracy', desc: 'Factual correctness of core concepts and mechanics.' },
    { key: 'relevance', label: 'Relevance & Context', desc: 'How directly the answer addressed the prompt.' },
    { key: 'completeness', label: 'Completeness', desc: 'Coverage of expected concepts and edge cases.' },
    { key: 'clarity', label: 'Clarity & Structure', desc: 'Logical organization, precision, and readability.' },
  ];

  const strengthsList = Array.isArray(evaluation.strengths) ? evaluation.strengths : [];
  const gapsList = Array.isArray(evaluation.missing_concepts) ? evaluation.missing_concepts : [];

  return (
    <div className="flex flex-col w-full max-w-5xl mx-auto px-4 sm:px-6 pt-6 pb-20 text-[#1b1c17]">
      {/* 1. Sub-Header & Metadata Strip */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleNextStep}
            className="inline-flex items-center gap-1.5 text-[#454742] hover:text-[#1b1c17] text-xs font-semibold transition-colors group cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 transition-transform group-hover:-translate-x-1" />
            <span>{interview?.status === 'completed' ? 'Back to Final Report' : 'Back to Arena'}</span>
          </button>
          <span className="text-[#c6c7c0] font-mono text-xs">/</span>
          <span className="font-mono text-xs text-[#767871] tracking-tight uppercase">
            {isSkipped ? 'Question Skipped' : 'Question Evaluation'}
          </span>
        </div>

        {/* Engine Telemetry Pill */}
        <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#eae8df] rounded-full self-start md:self-auto border border-[#c6c7c0]">
          <span className={`w-2 h-2 rounded-full ${evaluation.is_fallback ? 'bg-[#767871]' : 'bg-[#4b6700]'}`}></span>
          <span className="font-mono text-xs text-[#454742]">
            {isSkipped
              ? 'Not sent for evaluation'
              : evaluation.is_fallback
                ? 'Offline Calibrated Engine'
                : (evaluation.model_identifier || 'PrepPulse AI Evaluation Engine')}
          </span>
        </div>
      </div>

      {/* 2. Primary Header & Topic Identification */}
      <div className="flex flex-col gap-1.5 mb-8">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs uppercase tracking-wider px-2 py-0.5 bg-[#f0eee5] text-[#1b1c17] font-semibold rounded border border-[#c6c7c0]">
            {evaluation.topic || 'General'}
          </span>
          <span className="font-mono text-xs text-[#767871] uppercase">
            Scale: 0–100
          </span>
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#1b1c17] tracking-tight mt-1">
          {evaluation.question_text || 'Interview Question'}
        </h1>
      </div>

      {/* Skipped notice OR 4-metric Score Hero */}
      {isSkipped ? (
        <div className="bg-[#ffdad6]/40 border border-[#ba1a1a]/30 rounded-xl p-6 mb-8 flex items-start gap-3">
          <Info className="w-5 h-5 text-[#93000a] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-[#93000a]">This question was skipped</h2>
            <p className="text-xs text-[#454742]">
              Skipped questions are not evaluated as completed answers and receive 0 points in the final session report.
            </p>
          </div>
        </div>
      ) : (
        <div className="bg-[#ffffff] border border-[#c6c7c0] rounded-xl p-6 sm:p-8 shadow-xs mb-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            {/* Left: Overall Score */}
            <div className="lg:col-span-5 flex flex-col justify-between h-full pr-0 lg:pr-8 lg:border-r border-[#c6c7c0]">
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs tracking-wider text-[#767871] uppercase font-semibold">
                    Overall Score
                  </span>
                  <span className="font-mono text-xs px-2 py-0.5 bg-[#c6f26a] text-[#141f00] rounded font-bold uppercase">
                    {ratingBadge}
                  </span>
                </div>
                <div className="flex items-baseline gap-2 mt-3">
                  <span className="font-mono text-5xl sm:text-6xl font-bold text-[#1b1c17] tracking-tighter leading-none">
                    {overall !== null ? overall : '--'}
                  </span>
                  <span className="font-mono text-xl text-[#767871]">/ 100</span>
                </div>
              </div>

              <div className="mt-6 pt-4 bg-[#f6f4eb] rounded-lg p-4 flex flex-col gap-1 border border-[#c6c7c0]">
                <span className="text-xs font-semibold text-[#1b1c17]">Scoring Rubric</span>
                <p className="text-xs text-[#454742]">
                  Composite score reflects Accuracy, Relevance, Completeness, and Clarity on a 0–100 scale.
                </p>
                <div className="w-full bg-[#eae8df] rounded-full h-1.5 mt-2 overflow-hidden">
                  <div className="bg-[#4b6700] h-full rounded-full transition-all duration-500" style={{ width: `${overall ?? 0}%` }}></div>
                </div>
              </div>
            </div>

            {/* Right: 4-Dimension Metric Matrix */}
            <div className="lg:col-span-7 flex flex-col gap-4 pl-0 lg:pl-4">
              {metrics.map((m) => {
                const rawVal = evaluation[m.key];
                const val = typeof rawVal === 'number' && Number.isFinite(rawVal) ? Math.round(rawVal * 10) / 10 : null;
                return (
                  <div key={m.key} className="flex flex-col gap-1.5 bg-[#f6f4eb]/60 p-3.5 rounded-lg border border-[#c6c7c0]/60">
                    <div className="flex justify-between items-baseline">
                      <span className="text-sm font-bold text-[#1b1c17]">{m.label}</span>
                      <span className="font-mono text-sm text-[#1b1c17] font-bold">
                        {val !== null ? `${val} / 100` : '--'}
                      </span>
                    </div>
                    <div className="w-full bg-[#eae8df] rounded-full h-2 overflow-hidden">
                      <div className="bg-[#1b1c17] h-full rounded-full transition-all duration-500" style={{ width: `${val ?? 0}%` }}></div>
                    </div>
                    <span className="text-xs text-[#767871]">{m.desc}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Candidate Submitted Answer */}
      {!isSkipped && (
        <div className="bg-[#ffffff] border border-[#c6c7c0] rounded-xl p-6 mb-8 shadow-xs space-y-2">
          <span className="font-mono text-xs uppercase text-[#454742] font-semibold tracking-wider">
            Your Submitted Answer
          </span>
          <div className="p-4 bg-[#f6f4eb] rounded-lg border border-[#e4e3da] text-sm text-[#1b1c17] leading-relaxed whitespace-pre-wrap">
            {evaluation.candidate_answer || 'No recorded answer text.'}
          </div>
        </div>
      )}

      {/* 4. Actionable Feedback Callout */}
      {!isSkipped && evaluation.feedback && (
        <div className="relative bg-[#ffffff] border border-[#c6c7c0] rounded-xl p-6 mb-8 shadow-xs overflow-hidden">
          <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-[#c6f26a]"></div>
          <div className="flex items-start gap-4 pl-2">
            <div className="w-10 h-10 rounded-full bg-[#f0eee5] flex items-center justify-center shrink-0 text-[#1b1c17]">
              <Brain className="w-5 h-5 text-[#4b6700]" />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-xs uppercase text-[#4b6700] font-semibold tracking-wider">
                Evaluator Feedback
              </span>
              <p className="text-sm text-[#1b1c17] leading-relaxed">
                {evaluation.feedback}
              </p>
              {evaluation.improvement_suggestion && (
                <p className="text-xs text-[#454742] leading-relaxed pt-1">
                  <strong>Next step:</strong> {evaluation.improvement_suggestion}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5. Qualitative Feedback Split Columns */}
      {!isSkipped && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
          {/* Column 1: Strengths */}
          <div className="bg-[#ffffff] border border-[#c6c7c0] rounded-xl p-6 shadow-xs flex flex-col">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[#c6c7c0]">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#4b6700]"></span>
                <h3 className="font-display text-lg font-bold text-[#1b1c17]">What Went Well</h3>
              </div>
              <span className="font-mono text-xs px-2 py-0.5 bg-[#f0eee5] text-[#454742] rounded">
                {strengthsList.length} Points
              </span>
            </div>

            <ul className="flex flex-col gap-3">
              {strengthsList.length > 0 ? (
                strengthsList.map((str, idx) => (
                  <li key={idx} className="flex items-start gap-3">
                    <div className="w-5 h-5 rounded-full bg-[#f0eee5] flex items-center justify-center shrink-0 mt-0.5 text-[#4b6700]">
                      <Check className="w-3.5 h-3.5" />
                    </div>
                    <p className="text-xs text-[#454742] leading-relaxed font-medium">{str}</p>
                  </li>
                ))
              ) : (
                <li className="text-xs text-[#767871]">No strengths recorded for this response.</li>
              )}
            </ul>
          </div>

          {/* Column 2: Missing Concepts & Gaps */}
          <div className="bg-[#ffffff] border border-[#c6c7c0] rounded-xl p-6 shadow-xs flex flex-col">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[#c6c7c0]">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#ba1a1a]"></span>
                <h3 className="font-display text-lg font-bold text-[#1b1c17]">Gaps &amp; Missing Concepts</h3>
              </div>
              <span className="font-mono text-xs px-2 py-0.5 bg-[#ffdad6] text-[#ba1a1a] rounded font-semibold">
                {gapsList.length} Gaps
              </span>
            </div>

            <ul className="flex flex-col gap-3">
              {gapsList.length > 0 ? (
                gapsList.map((gap, idx) => (
                  <li key={idx} className="flex items-start gap-3">
                    <div className="w-5 h-5 rounded-full bg-[#ffdad6] flex items-center justify-center shrink-0 mt-0.5 text-[#ba1a1a]">
                      <AlertTriangle className="w-3.5 h-3.5" />
                    </div>
                    <p className="text-xs text-[#454742] leading-relaxed">{gap}</p>
                  </li>
                ))
              ) : (
                <li className="text-xs text-[#767871]">No missing concepts flagged.</li>
              )}
            </ul>
          </div>
        </div>
      )}

      {/* 6. Expandable Model Answer (Only real evaluation.model_answer, zero hardcoded snippets) */}
      <div className="bg-[#ffffff] border border-[#c6c7c0] rounded-xl shadow-xs mb-8 overflow-hidden">
        <button
          type="button"
          onClick={() => setModelAnswerOpen(!modelAnswerOpen)}
          className="w-full px-6 py-4 flex items-center justify-between text-left hover:bg-[#f6f4eb] transition-colors focus:outline-none cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[#f0eee5] rounded text-[#1b1c17]">
              <Terminal className="w-4 h-4" />
            </div>
            <div className="flex flex-col">
              <span className="font-display text-sm font-bold text-[#1b1c17]">
                Suggested / Model Answer
              </span>
              <span className="text-xs text-[#767871]">
                Reference answer tailored to this question
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-[#767871] font-medium">
              {modelAnswerOpen ? 'COLLAPSE' : 'EXPAND'}
            </span>
            <ChevronDown className={`w-4 h-4 text-[#1b1c17] transition-transform duration-300 ${modelAnswerOpen ? 'rotate-180' : ''}`} />
          </div>
        </button>

        {modelAnswerOpen && (
          <div className="px-6 pb-6 pt-3 bg-[#f6f4eb] border-t border-[#c6c7c0]">
            {evaluation.model_answer ? (
              <div className="space-y-3">
                <div className="p-4 bg-[#1b1c17] text-[#dfe4d8] rounded-lg border border-[#2c3328] text-xs font-mono leading-relaxed whitespace-pre-wrap">
                  {evaluation.model_answer}
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={copyModelAnswer}
                    className="inline-flex items-center gap-1.5 text-xs font-mono text-[#1b1c17] hover:text-[#4b6700] cursor-pointer"
                  >
                    {copied ? <CheckCheck className="w-3.5 h-3.5 text-[#4b6700]" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy Model Answer'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs font-mono text-[#767871]">
                Model answer is not available for this question.
              </p>
            )}
          </div>
        )}
      </div>

      {/* 7. Action Command Bar */}
      <div className="bg-[#ffffff] border border-[#c6c7c0] rounded-xl p-4 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-4">
        <Link
          to="/history"
          className="flex items-center justify-center gap-2 px-4 py-2 bg-[#f0eee5] hover:bg-[#eae8df] text-[#1b1c17] text-xs font-semibold rounded-lg border border-[#c6c7c0] transition-colors w-full sm:w-auto"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Interview History</span>
        </Link>

        <button
          type="button"
          onClick={handleNextStep}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#c6f26a] hover:bg-[#abd551] text-[#141f00] text-xs font-bold px-6 py-2.5 rounded-lg transition-all shadow-xs cursor-pointer"
        >
          <span>
            {interview?.status === 'completed' || interview?.status === 'expired'
              ? 'View Final Session Report'
              : 'Proceed to Next Arena Question'}
          </span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
