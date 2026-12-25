import React, { useState, useEffect } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowRight,
  Printer,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertTriangle,
  Lightbulb,
  Sparkles,
  ArrowLeft,
  RotateCcw,
  ShieldCheck,
  Target,
  Award,
  Clock,
  Compass,
  Info
} from 'lucide-react';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';

const formatDuration = (seconds) => {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
};

export const FinalReportPage = () => {
  const params = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const id = params.id || searchParams.get('id') || searchParams.get('interview_id');

  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState(null);
  const [expandedQuestions, setExpandedQuestions] = useState({});

  useEffect(() => {
    const fetchReport = async () => {
      try {
        setLoading(true);
        setError(null);
        let targetId = id;

        if (!targetId) {
          const historyData = await api.history.list({ limit: 1 });
          if (historyData?.items && historyData.items.length > 0) {
            targetId = historyData.items[0].id;
          } else {
            setError('No interview session found to generate a report.');
            setLoading(false);
            return;
          }
        }

        const data = await api.interviews.getReport(targetId);
        setReport(data);
      } catch (err) {
        console.error('Failed to load final report:', err);
        setError(err.message || 'Unable to retrieve interview debrief.');
      } finally {
        setLoading(false);
      }
    };
    fetchReport();
  }, [id]);

  const handleRetryEvaluation = async () => {
    const targetId = report?.interview_id || id;
    if (!targetId || retrying) return;
    try {
      setRetrying(true);
      setError(null);
      const updated = await api.interviews.retryEvaluation(targetId);
      setReport(updated);
    } catch (err) {
      console.error('Retry evaluation failed:', err);
      setError(err.message || 'Retry evaluation failed.');
    } finally {
      setRetrying(false);
    }
  };

  const toggleQuestionExpand = (qId) => {
    setExpandedQuestions((prev) => ({
      ...prev,
      [qId]: !prev[qId]
    }));
  };

  const handlePrint = () => {
    window.print();
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[70vh] gap-4">
        <div className="w-12 h-12 border-3 border-[#1b1c17] border-t-[#c6f26a] rounded-full animate-spin" />
        <p className="font-mono text-xs uppercase tracking-widest text-[#767871]">
          Loading Final Performance Report...
        </p>
      </div>
    );
  }

  if (error && !report) {
    return (
      <div className="max-w-xl mx-auto my-12 p-8 bg-[#ffffff] border border-[#c6c7c0] rounded-2xl text-center shadow-lg">
        <AlertTriangle className="w-12 h-12 text-[#ba1a1a] mx-auto mb-4" />
        <h2 className="text-xl font-bold tracking-tight mb-2 text-[#1b1c17]">Report Unavailable</h2>
        <p className="text-xs text-[#454742] mb-6 font-mono leading-relaxed">{error || 'Session report not found.'}</p>
        <div className="flex items-center justify-center gap-3">
          {id && (
            <Button onClick={handleRetryEvaluation} variant="outline" size="sm" disabled={retrying}>
              {retrying ? 'Retrying...' : 'Retry Evaluation'}
            </Button>
          )}
          <Button onClick={() => navigate('/dashboard')} variant="primary" size="sm">
            Return to Dashboard
          </Button>
        </div>
      </div>
    );
  }

  const evalStatus = (report.evaluation_status || 'not_started').toLowerCase();
  const isEvalComplete = evalStatus === 'completed';
  const isEvalFailed = evalStatus === 'failed';
  const isEvalPending = evalStatus === 'pending' || evalStatus === 'not_started' || evalStatus === 'partial';
  const hasOverallScore = typeof report.overall_score === 'number' && Number.isFinite(report.overall_score);
  const overall = hasOverallScore ? Math.round(report.overall_score) : null;

  const scoreBadgeColor =
    overall === null
      ? 'bg-[#eae8df] text-[#454742]'
      : overall >= 85
        ? 'bg-[#c6f26a] text-[#141f00]'
        : overall >= 70
          ? 'bg-[#f0eee5] text-[#1b1c17]'
          : 'bg-[#ffdad6] text-[#93000a]';

  const roundName = report.round_type || report.interview_type || 'Technical';
  const detailedQuestions = report.detailed_questions || report.evaluations || [];
  const roundAssessment = report.round_specific_assessment || null;
  const readiness = report.readiness_assessment || null;
  const improvementPlan = report.actionable_improvement_plan || null;
  const selectedTopics = Array.isArray(report.selected_topics) ? report.selected_topics : [];

  const totalConfigured = report.total_questions ?? detailedQuestions.length;
  const answeredCount = report.answered_questions ?? detailedQuestions.filter(
    (q) => q.status === 'evaluated' || q.status === 'submitted' || (q.candidate_answer && !q.candidate_answer.includes('No answer') && !q.candidate_answer.includes('Skipped'))
  ).length;
  const skippedCount = report.skipped_questions ?? detailedQuestions.filter(
    (q) => q.status === 'skipped' || (q.candidate_answer && q.candidate_answer.includes('Skipped'))
  ).length;
  const unansweredCount = report.unanswered_questions ?? Math.max(0, totalConfigured - answeredCount - skippedCount);

  return (
    <div className="max-w-5xl mx-auto space-y-8 pb-16 print:p-0 print:space-y-4 text-[#1b1c17]">
      {/* Retry error alert */}
      {error && (
        <div role="alert" className="p-3.5 bg-[#ffdad6] border border-[#ba1a1a]/40 text-[#93000a] text-xs rounded-xl font-medium flex items-center justify-between gap-3">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="font-mono uppercase underline cursor-pointer">Dismiss</button>
        </div>
      )}

      {/* Pending / Failed / Offline Notice Banner */}
      {(isEvalFailed || isEvalPending || report.is_fallback) && (
        <div
          className={`p-4 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isEvalFailed
              ? 'bg-[#ffdad6]/50 border-[#ba1a1a]/40 text-[#93000a]'
              : 'bg-[#f0eee5] border-[#c6c7c0] text-[#454742]'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              {isEvalFailed && (
                <span>
                  <strong>Evaluation failed.</strong> Your submitted answers are preserved. {report.last_evaluation_error || 'Please retry evaluation.'}
                </span>
              )}
              {!isEvalFailed && isEvalPending && (
                <span>
                  <strong>Evaluation {evalStatus.replace('_', ' ')}.</strong> Complete evaluation to generate full question-wise feedback and final score.
                </span>
              )}
              {isEvalComplete && report.is_fallback && (
                <span>
                  <strong>Offline Calibrated Mode:</strong> The live Python AI / Groq service was unreachable when this report was generated, so scores reflect the deterministic calibrated fallback engine.
                </span>
              )}
            </div>
          </div>
          {(isEvalFailed || isEvalPending) && (
            <Button variant="primary" size="sm" onClick={handleRetryEvaluation} disabled={retrying} className="shrink-0">
              {retrying ? 'Synthesizing...' : 'Run Evaluation'}
            </Button>
          )}
        </div>
      )}

      {/* Top Header & Quick Actions */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-[#c6c7c0] pb-4 print:hidden">
        <div className="flex items-center gap-3">
          <Link
            to="/history"
            className="p-2 rounded-lg hover:bg-[#f6f4eb] text-[#454742] transition-colors border border-transparent hover:border-[#c6c7c0]"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-widest text-[#4b6700] font-bold">
                Final Performance Report
              </span>
              <span className="text-xs text-[#c6c7c0]">•</span>
              <span className="font-mono text-[10px] text-[#767871] uppercase">
                ID: {report.interview_id?.slice(-8) || id?.slice(-8) || 'SESSION'}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight capitalize mt-0.5">
              {report.job_role} • {roundName} Round ({report.difficulty})
            </h1>
            {selectedTopics.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                {selectedTopics.map((topic, idx) => (
                  <span key={idx} className="font-mono text-[10px] px-2 py-0.5 rounded bg-[#f0eee5] border border-[#c6c7c0] text-[#454742]">
                    {topic}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="outline"
            size="sm"
            onClick={handleRetryEvaluation}
            disabled={retrying}
            className="gap-2 cursor-pointer text-xs"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
            <span>{retrying ? 'Synthesizing...' : 'Retry Evaluation'}</span>
          </Button>

          <Button variant="outline" size="sm" onClick={handlePrint} className="gap-2 cursor-pointer text-xs">
            <Printer className="w-3.5 h-3.5" />
            <span>Export / Print</span>
          </Button>

          <Button
            variant="primary"
            size="sm"
            onClick={() => navigate('/dashboard')}
            className="gap-2 cursor-pointer text-xs"
          >
            <span>Dashboard</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* SECTION 1: Overall Score & Performance Summary */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 bg-[#ffffff] border border-[#c6c7c0] rounded-2xl p-6 sm:p-8 shadow-xs">
        <div className="md:col-span-5 flex flex-col justify-between border-b md:border-b-0 md:border-r border-[#e4e3da] pb-6 md:pb-0 md:pr-8">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <Badge variant="lime" className="font-mono text-[10px] uppercase tracking-wider font-bold">
                {roundName} Round
              </Badge>
              {report.xp_earned ? (
                <Badge variant="gray" className="font-mono text-[10px] uppercase font-bold tracking-wider">
                  +{report.xp_earned} XP EARNED
                </Badge>
              ) : null}
            </div>

            <div className="flex items-baseline gap-3 my-2">
              <span className="text-6xl font-black tracking-tighter text-[#1b1c17]">
                {overall !== null ? overall : '--'}
              </span>
              <span className="text-sm font-mono text-[#767871]">/ 100 Composite</span>
            </div>

            <div className="inline-block mt-1">
              <span className={`px-2.5 py-1 rounded text-xs font-mono font-bold uppercase ${scoreBadgeColor}`}>
                {readiness?.readiness_level || (overall === null ? 'Pending Evaluation' : overall >= 80 ? 'Interview Ready' : 'Developing')}
              </span>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-[#e4e3da] text-xs font-mono text-[#767871] space-y-1.5">
            <div className="flex justify-between">
              <span>Total Configured:</span>
              <span className="font-bold text-[#1b1c17]">{totalConfigured}</span>
            </div>
            <div className="flex justify-between">
              <span>Answered:</span>
              <span className="font-bold text-[#4b6700]">{answeredCount}</span>
            </div>
            <div className="flex justify-between">
              <span>Skipped:</span>
              <span className="font-bold text-[#9c4300]">{skippedCount}</span>
            </div>
            <div className="flex justify-between">
              <span>Unanswered:</span>
              <span className="font-bold text-[#ba1a1a]">{unansweredCount}</span>
            </div>
            <div className="flex justify-between">
              <span>Duration:</span>
              <span className="font-bold text-[#1b1c17] inline-flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {formatDuration(report.duration_seconds)}
              </span>
            </div>
            {report.ended_reason && (
              <div className="flex justify-between">
                <span>Completion Mode:</span>
                <span className="font-bold text-[#1b1c17] uppercase">
                  {report.ended_reason === 'time_expired' ? 'Timer Expired' : 'Manual'}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Seniority Target:</span>
              <span className="font-bold text-[#1b1c17] uppercase">{report.difficulty}</span>
            </div>
            <div className="flex justify-between items-center pt-1 border-t border-[#e4e3da]/60">
              <span>Evaluation Status:</span>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded border uppercase ${
                  isEvalComplete
                    ? 'text-[#4b6700] bg-[#f0eee5] border-[#c6c7c0]'
                    : isEvalFailed
                      ? 'text-[#93000a] bg-[#ffdad6] border-[#ba1a1a]/30'
                      : 'text-[#454742] bg-[#f0eee5] border-[#c6c7c0]'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${isEvalComplete ? 'bg-[#4b6700]' : isEvalFailed ? 'bg-[#ba1a1a]' : 'bg-[#767871]'}`}></span>
                {evalStatus.toUpperCase()}
              </span>
            </div>
          </div>
        </div>

        {/* Performance Summary & Score Explanation */}
        <div className="md:col-span-7 flex flex-col justify-between space-y-4">
          <div>
            <span className="font-mono text-xs uppercase tracking-wider text-[#454742] font-semibold flex items-center gap-1.5 mb-2">
              <Sparkles className="w-3.5 h-3.5 text-[#4b6700]" />
              <span>01 // Performance Summary &amp; Score Calibration</span>
            </span>
            <p className="text-sm font-body leading-relaxed text-[#1b1c17] font-medium">
              {report.performance_summary || 'Performance summary is not available yet.'}
            </p>
          </div>

          <div className="bg-[#f6f4eb] p-4 rounded-xl border border-[#c6c7c0] text-xs text-[#454742] leading-relaxed font-mono">
            <span className="font-bold text-[#1b1c17] block mb-1">Score Explanation:</span>
            {report.score_explanation ||
              (overall !== null
                ? `Composite score (${overall}/100) reflects accuracy, relevance, completeness, and clarity across ${totalConfigured} questions.`
                : 'No final score has been computed yet.')}
          </div>
        </div>
      </div>

      {/* SECTION 2: Round-Specific Assessment */}
      {roundAssessment && (roundAssessment.dimension_1 || roundAssessment.summary) && (
        <Card className="flex flex-col gap-6">
          <div className="flex items-center justify-between border-b border-[#c6c7c0] pb-3">
            <div>
              <span className="font-mono text-xs uppercase tracking-wider font-semibold text-[#1b1c17]">
                02 // Round-Specific Assessment Matrix ({roundName.toUpperCase()})
              </span>
              <p className="text-xs text-[#767871] mt-0.5">
                Evaluation dimensions tailored to {roundName} criteria
              </p>
            </div>
            <Badge variant="lime">0–100 Scale</Badge>
          </div>

          {roundAssessment.summary && (
            <p className="text-xs text-[#454742] leading-relaxed bg-[#f6f4eb] p-3 rounded-lg border border-[#c6c7c0]">
              {roundAssessment.summary}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {['dimension_1', 'dimension_2', 'dimension_3', 'dimension_4'].map((dimKey, idx) => {
              const dim = roundAssessment[dimKey];
              if (!dim) return null;
              return (
                <div key={idx} className="bg-[#f6f4eb] border border-[#c6c7c0] p-4 rounded-xl flex flex-col justify-between">
                  <div>
                    <span className="font-mono text-[11px] text-[#767871] uppercase tracking-wider block mb-1">
                      {dim.name}
                    </span>
                    <span className="text-2xl font-black text-[#1b1c17]">
                      {typeof dim.score === 'number' ? `${Math.round(dim.score)}%` : '—'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#454742] leading-snug mt-3">
                    {dim.description}
                  </p>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* SECTION 3: Question-by-Question Feedback */}
      <Card className="flex flex-col gap-6">
        <div className="flex items-center justify-between border-b border-[#c6c7c0] pb-3">
          <div>
            <span className="font-mono text-xs uppercase tracking-wider font-semibold text-[#1b1c17]">
              03 // Question-by-Question Feedback &amp; Model Answers
            </span>
            <p className="text-xs text-[#767871] mt-0.5">
              Detailed breakdown of candidate responses, scores, gaps, and suggested answers
            </p>
          </div>
          <span className="font-mono text-xs text-[#767871]">
            {detailedQuestions.length} Questions
          </span>
        </div>

        <div className="space-y-4">
          {detailedQuestions.map((q, idx) => {
            const qId = q.question_id || q.id || idx;
            const isExpanded = !!expandedQuestions[qId];
            const rawScore = q.score ?? q.overall_score;
            const hasScore = typeof rawScore === 'number' && Number.isFinite(rawScore);
            const qScore = hasScore ? Math.round(rawScore) : null;

            const isSkipped =
              q.status === 'skipped' ||
              (!q.status && q.candidate_answer && q.candidate_answer.includes('Skipped'));
            const isUnanswered =
              q.status === 'unanswered' ||
              q.status === 'draft' ||
              (!q.status && !isSkipped && (!q.candidate_answer || q.candidate_answer.includes('No answer submitted')));
            const isAnswered = !isSkipped && !isUnanswered;

            const modelAnswer = q.stronger_answer_example || q.model_answer || '';

            return (
              <div
                key={qId}
                className="border border-[#c6c7c0] rounded-xl overflow-hidden bg-[#ffffff] transition-all"
              >
                {/* Question Header Accordion Trigger */}
                <button
                  type="button"
                  onClick={() => toggleQuestionExpand(qId)}
                  className="w-full p-4 sm:p-5 flex items-start sm:items-center justify-between gap-4 text-left hover:bg-[#f6f4eb]/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-start sm:items-center gap-3">
                    <span className="w-7 h-7 rounded-lg bg-[#1b1c17] text-[#c6f26a] font-mono text-xs font-bold flex items-center justify-center shrink-0">
                      {q.order || idx + 1}
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="font-mono text-[10px] uppercase font-bold text-[#4b6700] bg-[#f0eee5] px-2 py-0.5 rounded border border-[#c6c7c0]">
                          {q.topic || 'General'}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-[#1b1c17]">
                          Score: {qScore !== null ? `${qScore}/100` : 'Pending'}
                        </span>
                        {isSkipped ? (
                          <span className="font-mono text-[10px] font-semibold text-[#93000a] bg-[#ffdad6] px-2 py-0.5 rounded border border-[#ba1a1a]/30">
                            Skipped (0 pts)
                          </span>
                        ) : isUnanswered ? (
                          <span className="font-mono text-[10px] font-semibold text-[#454742] bg-[#f0eee5] px-2 py-0.5 rounded border border-[#c6c7c0]">
                            Unanswered (0 pts)
                          </span>
                        ) : (
                          <span className="font-mono text-[10px] font-semibold text-[#4b6700] bg-[#eef7db] px-2 py-0.5 rounded border border-[#c6f26a]">
                            Answered
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm font-bold text-[#1b1c17] line-clamp-2">
                        {q.question_text}
                      </h4>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-mono text-[#767871] hidden sm:inline">
                      {isExpanded ? 'Hide Analysis' : 'View Analysis'}
                    </span>
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4 text-[#1b1c17]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#1b1c17]" />
                    )}
                  </div>
                </button>

                {/* Expanded Question Content */}
                {isExpanded && (
                  <div className="p-5 sm:p-6 border-t border-[#e4e3da] bg-[#fbf9f0]/40 space-y-5">
                    {/* 4D mini breakdown if evaluated */}
                    {isAnswered && (q.technical_accuracy != null || q.relevance != null || q.completeness != null || q.clarity != null) && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center font-mono text-xs">
                        <div className="p-2 bg-[#ffffff] rounded border border-[#e4e3da]">
                          <span className="text-[10px] text-[#767871] block">Accuracy</span>
                          <strong>{Math.round(q.technical_accuracy ?? 0)}</strong>
                        </div>
                        <div className="p-2 bg-[#ffffff] rounded border border-[#e4e3da]">
                          <span className="text-[10px] text-[#767871] block">Relevance</span>
                          <strong>{Math.round(q.relevance ?? 0)}</strong>
                        </div>
                        <div className="p-2 bg-[#ffffff] rounded border border-[#e4e3da]">
                          <span className="text-[10px] text-[#767871] block">Completeness</span>
                          <strong>{Math.round(q.completeness ?? 0)}</strong>
                        </div>
                        <div className="p-2 bg-[#ffffff] rounded border border-[#e4e3da]">
                          <span className="text-[10px] text-[#767871] block">Clarity</span>
                          <strong>{Math.round(q.clarity ?? 0)}</strong>
                        </div>
                      </div>
                    )}

                    {/* Candidate Answer */}
                    <div className="space-y-1.5">
                      <span className="font-mono text-[11px] uppercase tracking-wider font-semibold text-[#454742]">
                        Candidate Submitted Response:
                      </span>
                      <div className="p-3.5 bg-[#ffffff] rounded-lg border border-[#c6c7c0] text-xs font-body text-[#1b1c17] leading-relaxed whitespace-pre-wrap">
                        {isSkipped
                          ? '(Question skipped by candidate)'
                          : isUnanswered
                            ? '(No answer submitted)'
                            : q.candidate_answer || '(No answer provided)'}
                      </div>
                    </div>

                    {/* What went well & What was missing */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="p-3.5 bg-[#f0eee5] rounded-lg border border-[#c6c7c0] space-y-1.5">
                        <span className="font-mono text-[11px] font-bold text-[#4b6700] uppercase flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>What Was Done Well</span>
                        </span>
                        {Array.isArray(q.what_went_well) && q.what_went_well.length > 0 ? (
                          <ul className="text-xs text-[#1b1c17] space-y-1 list-disc list-inside">
                            {q.what_went_well.map((item, i) => <li key={i}>{item}</li>)}
                          </ul>
                        ) : (
                          <p className="text-xs text-[#767871]">
                            {isSkipped ? 'Question skipped.' : 'No strengths recorded.'}
                          </p>
                        )}
                      </div>

                      <div className="p-3.5 bg-[#ffdad6]/40 rounded-lg border border-[#ba1a1a]/30 space-y-1.5">
                        <span className="font-mono text-[11px] font-bold text-[#93000a] uppercase flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-[#ba1a1a]" />
                          <span>What Was Missing / Incorrect</span>
                        </span>
                        {Array.isArray(q.what_was_missing) && q.what_was_missing.length > 0 ? (
                          <ul className="text-xs text-[#1b1c17] space-y-1 list-disc list-inside">
                            {q.what_was_missing.map((item, i) => <li key={i}>{item}</li>)}
                          </ul>
                        ) : (
                          <p className="text-xs text-[#767871]">No specific gaps recorded.</p>
                        )}
                      </div>
                    </div>

                    {/* Improvement suggestion */}
                    {q.improvement_suggestion && (
                      <div className="p-3.5 bg-[#ffffff] rounded-lg border border-[#c6c7c0] space-y-1">
                        <span className="font-mono text-[11px] font-bold text-[#1b1c17] uppercase flex items-center gap-1.5">
                          <Lightbulb className="w-3.5 h-3.5 text-[#4b6700]" />
                          <span>Concrete Suggestion for Improvement</span>
                        </span>
                        <p className="text-xs text-[#454742] leading-relaxed">
                          {q.improvement_suggestion}
                        </p>
                      </div>
                    )}

                    {/* Suggested / Model Answer */}
                    <div className="p-3.5 bg-[#1b1c17] text-[#ffffff] rounded-lg space-y-1.5">
                      <span className="font-mono text-[11px] font-bold text-[#c6f26a] uppercase flex items-center gap-1.5">
                        <Award className="w-3.5 h-3.5" />
                        <span>Suggested / Model Answer</span>
                      </span>
                      <p className="text-xs font-mono text-[#c6c7c0] leading-relaxed whitespace-pre-wrap">
                        {modelAnswer || 'Model answer unavailable for this question.'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* SECTION 4 & 5: Strengths & Areas for Improvement */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <Card className="flex flex-col gap-4">
          <div className="flex items-center gap-2 border-b border-[#c6c7c0] pb-3">
            <CheckCircle2 className="w-4 h-4 text-[#4b6700]" />
            <span className="font-mono text-xs uppercase tracking-wider font-semibold text-[#1b1c17]">
              04 // Demonstrated Strengths
            </span>
          </div>
          {Array.isArray(report.strengths) && report.strengths.length > 0 ? (
            <ul className="space-y-2.5 text-xs text-[#1b1c17]">
              {report.strengths.map((str, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#4b6700] mt-1.5 shrink-0" />
                  <span className="leading-relaxed">{str}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[#767871]">No overall strengths recorded yet.</p>
          )}
        </Card>

        <Card className="flex flex-col gap-4">
          <div className="flex items-center gap-2 border-b border-[#c6c7c0] pb-3">
            <AlertTriangle className="w-4 h-4 text-[#ba1a1a]" />
            <span className="font-mono text-xs uppercase tracking-wider font-semibold text-[#1b1c17]">
              05 // Key Areas for Improvement
            </span>
          </div>
          {Array.isArray(report.areas_for_improvement) && report.areas_for_improvement.length > 0 ? (
            <ul className="space-y-2.5 text-xs text-[#1b1c17]">
              {report.areas_for_improvement.map((gap, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#ba1a1a] mt-1.5 shrink-0" />
                  <span className="leading-relaxed">{gap}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[#767871]">No improvement areas recorded yet.</p>
          )}
        </Card>
      </div>

      {/* SECTION 6: Actionable Improvement Plan */}
      {improvementPlan && (
        <Card className="flex flex-col gap-6">
          <div className="flex items-center justify-between border-b border-[#c6c7c0] pb-3">
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-[#4b6700]" />
              <span className="font-mono text-xs uppercase tracking-wider font-semibold text-[#1b1c17]">
                06 // Actionable Improvement Plan
              </span>
            </div>
            <Badge variant="lime">Roadmap</Badge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[#f6f4eb] p-4 rounded-xl border border-[#c6c7c0] space-y-2">
              <span className="font-mono text-[11px] font-bold text-[#1b1c17] uppercase block">
                Priority Topics to Revise
              </span>
              {(improvementPlan.priority_topics_to_revise || report.weakest_topics || []).length > 0 ? (
                <ul className="text-xs text-[#454742] space-y-1.5 list-disc list-inside">
                  {(improvementPlan.priority_topics_to_revise || report.weakest_topics).map((topic, i) => (
                    <li key={i} className="font-medium text-[#1b1c17]">{topic}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[#767871]">—</p>
              )}
            </div>

            <div className="bg-[#f6f4eb] p-4 rounded-xl border border-[#c6c7c0] space-y-2">
              <span className="font-mono text-[11px] font-bold text-[#1b1c17] uppercase block">
                Skills to Practice
              </span>
              {Array.isArray(improvementPlan.skills_to_practice) && improvementPlan.skills_to_practice.length > 0 ? (
                <ul className="text-xs text-[#454742] space-y-1.5 list-disc list-inside">
                  {improvementPlan.skills_to_practice.map((skill, i) => (
                    <li key={i}>{skill}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[#767871]">—</p>
              )}
            </div>

            <div className="bg-[#f6f4eb] p-4 rounded-xl border border-[#c6c7c0] space-y-2">
              <span className="font-mono text-[11px] font-bold text-[#1b1c17] uppercase block">
                Suggested Practice Exercises
              </span>
              {Array.isArray(improvementPlan.suggested_exercises) && improvementPlan.suggested_exercises.length > 0 ? (
                <ul className="text-xs text-[#454742] space-y-1.5 list-disc list-inside">
                  {improvementPlan.suggested_exercises.map((ex, i) => (
                    <li key={i}>{ex}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[#767871]">—</p>
              )}
            </div>
          </div>

          {improvementPlan.next_step_plan && (
            <div className="p-4 bg-[#f0eee5] rounded-xl border border-[#4b6700]/30 text-xs text-[#1b1c17] flex items-start gap-3">
              <Compass className="w-5 h-5 text-[#4b6700] shrink-0 mt-0.5" />
              <div>
                <span className="font-bold block mb-0.5 font-mono">Next-Step Action Plan:</span>
                <p className="leading-relaxed">{improvementPlan.next_step_plan}</p>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* SECTION 7: Readiness Assessment */}
      {readiness?.readiness_level && (
        <Card className="flex flex-col gap-4">
          <div className="flex items-center gap-2 border-b border-[#c6c7c0] pb-3">
            <ShieldCheck className="w-4 h-4 text-[#4b6700]" />
            <span className="font-mono text-xs uppercase tracking-wider font-semibold text-[#1b1c17]">
              07 // Engineering Readiness Assessment
            </span>
          </div>

          <div className="bg-[#f6f4eb] p-5 rounded-xl border border-[#c6c7c0] space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono uppercase text-[#767871]">Candidate Standing:</span>
              <span className={`px-2.5 py-0.5 rounded text-xs font-mono font-bold uppercase ${scoreBadgeColor}`}>
                {readiness.readiness_level}
              </span>
              <span className="text-xs font-mono text-[#767871]">
                against {report.difficulty?.toUpperCase()} {report.job_role} standard
              </span>
            </div>

            {readiness.reasoning && (
              <p className="text-xs text-[#454742] leading-relaxed pt-1">
                {readiness.reasoning}
              </p>
            )}
          </div>
        </Card>
      )}

      {/* Bottom Navigation */}
      <div className="flex items-center justify-between pt-4 border-t border-[#c6c7c0] print:hidden">
        <Button variant="outline" size="md" onClick={() => navigate('/history')} className="gap-2 cursor-pointer">
          <ArrowLeft className="w-4 h-4" />
          <span>View Session History</span>
        </Button>

        <Button
          variant="primary"
          size="md"
          onClick={() => navigate('/interview/setup')}
          className="gap-2 cursor-pointer font-bold"
        >
          <span>Start New Mock Interview</span>
          <ArrowRight className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
};
