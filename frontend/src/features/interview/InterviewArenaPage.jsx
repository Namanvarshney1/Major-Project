import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import { api } from '../../lib/api';
import {
  Terminal,
  Timer,
  CheckCircle2,
  Code2,
  FileText,
  CloudCheck,
  CloudOff,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  Flag,
  Send,
  Loader2,
  SkipForward,
  Sparkles,
  Lock,
  ExternalLink
} from 'lucide-react';
import { Button } from '../../components/ui/Button';

const getDraftStorageKey = (interviewId, questionId) => `preppulse_draft_${interviewId}_${questionId}`;

export const InterviewArenaPage = () => {
  const params = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const interviewIdParam = params.id || searchParams.get('id') || searchParams.get('interview_id');

  // Session & question states
  const [interview, setInterview] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState({}); // { [questionId]: answerText }
  const [questionStatuses, setQuestionStatuses] = useState({}); // { [questionId]: 'unanswered'|'draft'|'submitted'|'skipped'|'evaluated' }
  const [evaluations, setEvaluations] = useState({}); // { [questionId]: evalSummary }
  const [markedForReview, setMarkedForReview] = useState({});

  // Synchronous refs to prevent stale closures & duplicate requests
  const answersRef = useRef({});
  const statusesRef = useRef({});
  const dirtyDraftsRef = useRef(new Set());
  const isInitialLoadRef = useRef(true);
  const debounceTimerRef = useRef(null);
  const submittingQuestionRef = useRef(false);
  const skippingQuestionRef = useRef(false);
  const submittingFinalRef = useRef(false);
  const timeExpiredHandledRef = useRef(false);
  const expiresAtMsRef = useRef(null);
  const startedAtMsRef = useRef(null);
  const serverOffsetMsRef = useRef(0);

  // Editor states
  const [activeTab, setActiveTab] = useState('written');
  const [savingAnswer, setSavingAnswer] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [lastSavedTime, setLastSavedTime] = useState(null);

  // Timer states
  const [timeRemaining, setTimeRemaining] = useState(null);
  const [timeElapsed, setTimeElapsed] = useState(0);
  const [timeoutTriggered, setTimeoutTriggered] = useState(false);

  // Flow & modal states
  const [loading, setLoading] = useState(true);
  const [submittingQuestion, setSubmittingQuestion] = useState(false);
  const [skippingQuestion, setSkippingQuestion] = useState(false);
  const [submittingEvaluation, setSubmittingEvaluation] = useState(false);
  const [finishModalOpen, setFinishModalOpen] = useState(false);
  const [error, setError] = useState(null);
  const [actionNotice, setActionNotice] = useState(null);

  const currentQuestion = questions[currentIndex] || null;
  const currentAnswer = currentQuestion ? (answers[currentQuestion.id] ?? '') : '';
  const currentStatus = currentQuestion ? (questionStatuses[currentQuestion.id] || 'unanswered') : 'unanswered';
  const currentEvaluation = currentQuestion ? (evaluations[currentQuestion.id] || null) : null;
  const isCurrentLocked =
    currentStatus === 'submitted' ||
    currentStatus === 'evaluated' ||
    skippingQuestion ||
    submittingQuestion ||
    timeoutTriggered ||
    interview?.status === 'completed' ||
    interview?.status === 'expired';

  // Keep refs mirrored with state
  useEffect(() => {
    statusesRef.current = questionStatuses;
  }, [questionStatuses]);

  const clearLocalDraft = (interviewId, questionId) => {
    try {
      localStorage.removeItem(getDraftStorageKey(interviewId, questionId));
    } catch {
      // Ignore storage access errors
    }
  };

  const writeLocalDraft = (interviewId, questionId, text) => {
    try {
      if (text && text.trim().length > 0) {
        localStorage.setItem(getDraftStorageKey(interviewId, questionId), text);
      } else {
        localStorage.removeItem(getDraftStorageKey(interviewId, questionId));
      }
    } catch {
      // Ignore storage quota errors
    }
  };

  const readLocalDraft = (interviewId, questionId) => {
    try {
      return localStorage.getItem(getDraftStorageKey(interviewId, questionId));
    } catch {
      return null;
    }
  };

  // 1. Load session and all questions
  const loadSession = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      let session = null;

      if (interviewIdParam) {
        session = await api.interviews.getById(interviewIdParam);
      } else {
        session = await api.interviews.getActive();
        if (!session) {
          navigate('/interview/setup');
          return;
        }
      }

      if (session.status === 'completed') {
        navigate(`/interview/${session.id}/report`);
        return;
      }

      setInterview(session);

      // Extract and validate questions
      const qList = Array.isArray(session.questions) && session.questions.length > 0
        ? session.questions
        : session.current_question
          ? [session.current_question]
          : [];

      if (qList.length === 0) {
        setError('This interview session has no valid questions. Please start a new interview.');
        setQuestions([]);
        return;
      }
      setQuestions(qList);

      // Restore answers, statuses, and local draft backups safely (never overwrite finalized answers)
      const initialAnswers = {};
      const initialStatuses = {};
      qList.forEach((q) => {
        const serverStatus = q.question_status || (q.is_submitted ? 'submitted' : q.is_skipped ? 'skipped' : (q.saved_answer || '').trim() ? 'draft' : 'unanswered');
        const isFinalized = serverStatus === 'submitted' || serverStatus === 'evaluated';
        const serverText = q.saved_answer || '';

        if (isFinalized) {
          initialAnswers[q.id] = q.submitted_answer || serverText;
          initialStatuses[q.id] = serverStatus;
          clearLocalDraft(session.id, q.id);
        } else {
          const localDraft = readLocalDraft(session.id, q.id);
          if (localDraft && localDraft.trim().length > 0 && serverText.trim().length === 0) {
            initialAnswers[q.id] = localDraft;
            initialStatuses[q.id] = serverStatus === 'skipped' ? 'skipped' : 'draft';
            dirtyDraftsRef.current.add(q.id);
          } else {
            initialAnswers[q.id] = serverText;
            initialStatuses[q.id] = serverStatus;
          }
        }
      });

      answersRef.current = initialAnswers;
      statusesRef.current = initialStatuses;
      setAnswers(initialAnswers);
      setQuestionStatuses(initialStatuses);

      // Set initial index only once to preserve navigation during async updates
      if (isInitialLoadRef.current) {
        const startIdx = Math.min(Math.max(0, session.current_question_index || 0), Math.max(0, qList.length - 1));
        setCurrentIndex(startIdx);
        isInitialLoadRef.current = false;
      }

      // Compute server-authoritative timer timestamps (prevents reset on refresh)
      const clientNow = Date.now();
      const serverNowMs = session.server_time ? new Date(session.server_time).getTime() : clientNow;
      serverOffsetMsRef.current = Number.isFinite(serverNowMs) ? serverNowMs - clientNow : 0;

      const startedMs = session.started_at
        ? new Date(session.started_at).getTime()
        : session.created_at
          ? new Date(session.created_at).getTime()
          : serverNowMs;
      startedAtMsRef.current = startedMs;
      setTimeElapsed(Math.max(0, Math.floor((serverNowMs - startedMs) / 1000)));

      if (session.timed_mode) {
        const fallbackExpiry = startedMs + (session.time_limit_mins || 10) * 60 * 1000;
        const expiresMs = session.expires_at
          ? new Date(session.expires_at).getTime()
          : typeof session.remaining_seconds === 'number'
            ? serverNowMs + session.remaining_seconds * 1000
            : fallbackExpiry;
        expiresAtMsRef.current = expiresMs;
        const remaining = Math.max(0, Math.ceil((expiresMs - serverNowMs) / 1000));
        setTimeRemaining(remaining);

        if (session.status === 'expired' || session.is_expired || remaining <= 0) {
          setTimeoutTriggered(true);
          timeExpiredHandledRef.current = true;
          setFinishModalOpen(true);
        }
      } else {
        expiresAtMsRef.current = null;
        setTimeRemaining(null);
      }
    } catch (err) {
      console.error('Failed to load arena session:', err);
      setError(err.message || 'Failed to initialize interview arena.');
    } finally {
      setLoading(false);
    }
  }, [interviewIdParam, navigate]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  // 2. Save Draft helper
  const saveAnswerInBackground = useCallback(async (questionId, text, updateIndex = false) => {
    if (!interview || !questionId) return false;
    const status = statusesRef.current[questionId];
    // Never send drafts for finalized answers or expired/completed interviews
    if (status === 'submitted' || status === 'evaluated' || interview.status !== 'in_progress' || timeExpiredHandledRef.current) {
      return true;
    }

    try {
      setSavingAnswer(true);
      setSaveError(null);
      const elapsedNow = startedAtMsRef.current
        ? Math.max(0, Math.floor((Date.now() + serverOffsetMsRef.current - startedAtMsRef.current) / 1000))
        : timeElapsed;

      const res = await api.interviews.saveAnswer(
        interview.id,
        questionId,
        text,
        elapsedNow,
        updateIndex
      );

      dirtyDraftsRef.current.delete(questionId);
      setLastSavedTime(new Date());
      if (res?.question_status) {
        setQuestionStatuses((prev) => {
          if (prev[questionId] === 'submitted' || prev[questionId] === 'evaluated') return prev;
          return { ...prev, [questionId]: res.question_status };
        });
      }
      return true;
    } catch (err) {
      if (err.status === 409) {
        // Interview expired or question already finalized
        if (err.message?.toLowerCase().includes('expired')) {
          setTimeoutTriggered(true);
          timeExpiredHandledRef.current = true;
          setFinishModalOpen(true);
        }
        return false;
      }
      setSaveError('Draft save failed — kept locally on this device.');
      return false;
    } finally {
      setSavingAnswer(false);
    }
  }, [interview, timeElapsed]);

  const saveCurrentAnswer = useCallback(async (specificAnswerText = null) => {
    if (!interview || !currentQuestion) return;
    const textToSave = specificAnswerText !== null ? specificAnswerText : (answersRef.current[currentQuestion.id] ?? '');
    await saveAnswerInBackground(currentQuestion.id, textToSave, true);
  }, [interview, currentQuestion, saveAnswerInBackground]);

  // 3. Authoritative single interval timer (survives re-renders & page refreshes)
  useEffect(() => {
    if (!interview || interview.status !== 'in_progress' || timeoutTriggered || submittingEvaluation) {
      return;
    }

    const tick = () => {
      const serverNow = Date.now() + serverOffsetMsRef.current;
      if (startedAtMsRef.current) {
        setTimeElapsed(Math.max(0, Math.floor((serverNow - startedAtMsRef.current) / 1000)));
      }
      if (interview.timed_mode && expiresAtMsRef.current) {
        const rem = Math.max(0, Math.ceil((expiresAtMsRef.current - serverNow) / 1000));
        setTimeRemaining(rem);
        if (rem <= 0 && !timeExpiredHandledRef.current) {
          timeExpiredHandledRef.current = true;
          setTimeoutTriggered(true);
        }
      }
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [interview, timeoutTriggered, submittingEvaluation]);

  // React to timer expiry outside setState updater
  useEffect(() => {
    if (!timeoutTriggered || !interview || interview.status === 'completed') return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setFinishModalOpen(true);
  }, [timeoutTriggered, interview]);

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const formatTimer = (seconds) => {
    const safe = Math.max(0, Math.floor(seconds || 0));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  // 4. Draft change handler with debounced backend persistence + local backup
  const handleAnswerChange = (text) => {
    if (!currentQuestion || isCurrentLocked || !interview) return;
    const qId = currentQuestion.id;
    answersRef.current[qId] = text;
    dirtyDraftsRef.current.add(qId);
    writeLocalDraft(interview.id, qId, text);
    setAnswers((prev) => ({ ...prev, [qId]: text }));
    setSaveError(null);
    setActionNotice(null);

    const hasContent = text.trim().length > 0;
    setQuestionStatuses((prev) => {
      const existing = prev[qId];
      if (existing === 'submitted' || existing === 'evaluated') return prev;
      return { ...prev, [qId]: hasContent ? 'draft' : 'unanswered' };
    });

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      saveAnswerInBackground(qId, text, false);
    }, 800);
  };

  // 5. Navigation Handlers
  const goToQuestion = (targetIndex) => {
    if (targetIndex < 0 || targetIndex >= questions.length) return;
    if (targetIndex === currentIndex) return;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (currentQuestion && dirtyDraftsRef.current.has(currentQuestion.id)) {
      const textToSave = answersRef.current[currentQuestion.id] ?? '';
      saveAnswerInBackground(currentQuestion.id, textToSave, false);
    }

    setError(null);
    setActionNotice(null);
    setCurrentIndex(targetIndex);
  };

  const handleNext = () => {
    if (currentIndex < questions.length - 1) {
      goToQuestion(currentIndex + 1);
    } else {
      if (currentQuestion && dirtyDraftsRef.current.has(currentQuestion.id)) {
        saveAnswerInBackground(currentQuestion.id, answersRef.current[currentQuestion.id] ?? '', true);
      }
      setFinishModalOpen(true);
    }
  };

  const handlePrevious = () => {
    if (currentIndex > 0) {
      goToQuestion(currentIndex - 1);
    }
  };

  const toggleMarkForReview = () => {
    if (!currentQuestion) return;
    setMarkedForReview((prev) => ({
      ...prev,
      [currentQuestion.id]: !prev[currentQuestion.id]
    }));
  };

  // 6. Per-Question Answer Submission (with duplicate-click protection)
  const handleSubmitCurrentAnswer = async () => {
    if (!interview || !currentQuestion || submittingQuestionRef.current || isCurrentLocked) return;
    const qId = currentQuestion.id;
    const trimmed = (answersRef.current[qId] ?? '').trim();
    if (!trimmed) {
      setError('Please enter an answer before submitting, or use Skip Question.');
      return;
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    submittingQuestionRef.current = true;
    setSubmittingQuestion(true);
    setError(null);
    setActionNotice(null);

    try {
      const elapsedNow = startedAtMsRef.current
        ? Math.max(0, Math.floor((Date.now() + serverOffsetMsRef.current - startedAtMsRef.current) / 1000))
        : timeElapsed;

      const evalRes = await api.interviews.submitAnswer(interview.id, qId, trimmed, elapsedNow);

      dirtyDraftsRef.current.delete(qId);
      clearLocalDraft(interview.id, qId);
      answersRef.current[qId] = evalRes.candidate_answer || trimmed;
      setAnswers((prev) => ({ ...prev, [qId]: evalRes.candidate_answer || trimmed }));
      setQuestionStatuses((prev) => ({ ...prev, [qId]: 'evaluated' }));
      setEvaluations((prev) => ({ ...prev, [qId]: evalRes }));
      setActionNotice(
        evalRes.duplicate
          ? 'This answer was already submitted and evaluated.'
          : 'Answer submitted and evaluated successfully.'
      );
    } catch (err) {
      if (err.status === 409 && err.message?.toLowerCase().includes('expired')) {
        setTimeoutTriggered(true);
        timeExpiredHandledRef.current = true;
        setFinishModalOpen(true);
      }
      setError(err.message || 'Failed to submit answer. Your draft is preserved — please retry.');
    } finally {
      setSubmittingQuestion(false);
      submittingQuestionRef.current = false;
    }
  };

  // 7. Skip Question handler
  const handleSkipQuestion = async () => {
    if (!interview || !currentQuestion || skippingQuestionRef.current || isCurrentLocked) return;
    const qId = currentQuestion.id;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    skippingQuestionRef.current = true;
    setSkippingQuestion(true);
    setError(null);
    setActionNotice(null);

    try {
      // Preserve any typed draft before marking skipped
      if (dirtyDraftsRef.current.has(qId) && (answersRef.current[qId] ?? '').trim().length > 0) {
        await saveAnswerInBackground(qId, answersRef.current[qId], false);
      }

      const res = await api.interviews.skip(interview.id, qId);
      setQuestionStatuses((prev) => ({ ...prev, [qId]: 'skipped' }));

      if (res?.is_last_question || currentIndex >= questions.length - 1) {
        setFinishModalOpen(true);
      } else {
        setCurrentIndex(currentIndex + 1);
      }
    } catch (err) {
      setError(err.message || 'Failed to skip question. Please try again.');
    } finally {
      setSkippingQuestion(false);
      skippingQuestionRef.current = false;
    }
  };

  // 8. Final Evaluation Submission (flushes all unsaved drafts first)
  const handleFinalSubmit = async () => {
    if (!interview || submittingFinalRef.current) return;
    submittingFinalRef.current = true;
    setFinishModalOpen(false);
    setSubmittingEvaluation(true);
    setError(null);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    try {
      // Flush ALL dirty unsubmitted drafts (skip finalized/skipped questions) if session is still active
      if (!timeoutTriggered && interview.status === 'in_progress') {
        const dirtyIds = Array.from(dirtyDraftsRef.current);
        for (const qId of dirtyIds) {
          const st = statusesRef.current[qId];
          if (st !== 'submitted' && st !== 'evaluated' && st !== 'skipped') {
            await saveAnswerInBackground(qId, answersRef.current[qId] ?? '', false);
          }
        }
      }

      // Trigger whole-interview evaluation
      await api.interviews.completeEvaluation(interview.id);

      // Clear local draft backups for this completed session
      questions.forEach((q) => clearLocalDraft(interview.id, q.id));

      navigate(`/interview/${interview.id}/report`);
    } catch (err) {
      console.error('Final evaluation submission error:', err);
      setError(err.message || 'Evaluation synthesis failed. Your answers are preserved — please retry.');
      setSubmittingEvaluation(false);
      submittingFinalRef.current = false;
    }
  };

  const switchToSandbox = () => {
    if (isCurrentLocked) return;
    setActiveTab('sandbox');
    if (!currentAnswer.includes('class') && !currentAnswer.includes('function') && !currentAnswer.includes('def ')) {
      const codeTemplate = `// Architectural implementation or pseudo-code\nfunction solution() {\n    // Implement core logic and explain operational trade-offs\n}\n`;
      handleAnswerChange(currentAnswer ? `${currentAnswer}\n\n${codeTemplate}` : codeTemplate);
    }
  };

  const switchToWritten = () => {
    setActiveTab('written');
  };

  // Accurate Status Counts
  const totalQuestions = questions.length || interview?.total_questions || 1;
  const submittedCount = questions.filter((q) => {
    const s = questionStatuses[q.id];
    return s === 'submitted' || s === 'evaluated';
  }).length;
  const draftCount = questions.filter((q) => {
    const s = questionStatuses[q.id];
    return s === 'draft' && (answers[q.id] || '').trim().length > 0;
  }).length;
  const skippedCount = questions.filter((q) => questionStatuses[q.id] === 'skipped').length;
  const unansweredCount = Math.max(0, totalQuestions - submittedCount - draftCount - skippedCount);
  const addressedCount = submittedCount + draftCount;
  const wordCount = currentAnswer.trim() ? currentAnswer.trim().split(/\s+/).length : 0;
  const progressPct = Math.round(((currentIndex + 1) / totalQuestions) * 100);
  const isTimerUrgent = interview?.timed_mode && typeof timeRemaining === 'number' && timeRemaining <= 60;

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[70vh] gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-[#1b1c17] border-t-[#c6f26a] animate-spin"></div>
        <span className="font-mono text-xs text-[#767871] uppercase tracking-wider">
          Synthesizing Arena Telemetry Stream &amp; Questions...
        </span>
      </div>
    );
  }

  // Recoverable fatal error view (e.g., 403 Forbidden, 404 Not Found, empty questions)
  if (!interview || questions.length === 0) {
    return (
      <div className="max-w-lg mx-auto my-16 p-8 bg-[#ffffff] border border-[#c6c7c0] rounded-2xl text-center shadow-lg">
        <AlertCircle className="w-12 h-12 text-[#ba1a1a] mx-auto mb-4" />
        <h2 className="font-display text-xl font-bold text-[#1b1c17] mb-2">Unable to Open Interview Arena</h2>
        <p className="text-xs font-mono text-[#454742] mb-6 leading-relaxed">
          {error || 'This interview session could not be loaded.'}
        </p>
        <div className="flex items-center justify-center gap-3">
          <Button variant="outline" size="sm" onClick={() => loadSession()}>
            Retry
          </Button>
          <Button variant="primary" size="sm" onClick={() => navigate('/dashboard')}>
            Return to Dashboard
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full pb-16 text-[#1b1c17] max-w-6xl mx-auto px-4 sm:px-6 pt-4">
      {/* Submitting Full Screen Loading Overlay */}
      {submittingEvaluation && (
        <div className="fixed inset-0 bg-[#1b1c17]/85 backdrop-blur-md z-50 flex flex-col items-center justify-center text-white p-6">
          <div className="w-16 h-16 rounded-full border-4 border-[#c6f26a] border-t-transparent animate-spin mb-6"></div>
          <h2 className="text-2xl font-bold tracking-tight mb-2">Synthesizing Whole-Interview Evaluation</h2>
          <p className="text-sm text-[#c6c7c0] max-w-md text-center font-mono leading-relaxed mb-4">
            Evaluating all {totalQuestions} questions across {interview?.job_role} rubric...
            Analyzing accuracy, relevance, completeness, clarity, and actionable improvement steps.
          </p>
          <div className="flex items-center gap-2 px-3 py-1.5 bg-[#ffffff]/10 rounded-full border border-white/10 text-xs font-mono text-[#c6f26a]">
            <Sparkles className="w-3.5 h-3.5" />
            <span>PrepPulse Evaluation Engine Active</span>
          </div>
        </div>
      )}

      {/* Time Expired Banner */}
      {timeoutTriggered && (
        <div
          role="alert"
          className="mb-4 p-3.5 bg-[#ffdad6] border border-[#ba1a1a]/50 text-[#93000a] text-xs rounded-xl font-semibold flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            <span>Time limit expired. Answer inputs are locked. Complete evaluation to view your final report.</span>
          </div>
          <Button variant="primary" size="sm" onClick={handleFinalSubmit} disabled={submittingEvaluation}>
            View Final Report
          </Button>
        </div>
      )}

      {/* Error Alert */}
      {error && (
        <div role="alert" className="mb-4 p-3.5 bg-[#ffdad6] border border-[#ba1a1a]/40 text-[#93000a] text-xs rounded-xl font-medium flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="font-mono text-xs uppercase underline cursor-pointer shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Success / Info Notice */}
      {actionNotice && !error && (
        <div role="status" className="mb-4 p-3 bg-[#eef7db] border border-[#4b6700]/40 text-[#1b1c17] text-xs rounded-xl font-medium flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#4b6700] shrink-0" />
            <span>{actionNotice}</span>
          </div>
          <button onClick={() => setActionNotice(null)} className="font-mono text-xs uppercase underline cursor-pointer shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* 1. Top Cockpit Banner */}
      <div className="w-full bg-[#1a1c18] text-[#ffffff] rounded-xl p-4 sm:p-5 shadow-xl flex flex-col gap-4 mb-6">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          {/* Metadata Badges */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 bg-[#181d15] text-[#dfe4d8] text-[11px] font-mono uppercase tracking-wider rounded border border-[#2c3328]">
              {interview.job_role}
            </span>
            <span className="px-3 py-1 bg-[#2c3328] text-[#c6f26a] text-[11px] font-mono tracking-normal rounded font-semibold uppercase">
              {(interview.round_type || interview.interview_type || 'TECHNICAL').toUpperCase()} ROUND
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#2c3328] text-[#ffffff] text-[11px] font-mono rounded font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-[#c6f26a]"></span>
              {(interview.difficulty || 'SENIOR').toUpperCase()} LEVEL
            </span>
          </div>

          {/* Question Summary & Progress Bar */}
          <div className="flex flex-col items-center gap-1.5 w-full lg:w-auto">
            <div className="flex items-center justify-between w-full lg:w-72 gap-2">
              <span className="text-[11px] font-mono text-[#80867b] uppercase tracking-wider">
                Question {String(currentIndex + 1).padStart(2, '0')} of {String(totalQuestions).padStart(2, '0')}
              </span>
              <span className="text-[11px] font-mono text-[#c6f26a] font-semibold">
                {addressedCount}/{totalQuestions} Answered
              </span>
            </div>
            <div className="w-full lg:w-72 h-1.5 bg-[#43483f]/40 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#c6f26a] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              ></div>
            </div>
          </div>

          {/* Timer & Controls */}
          <div className="flex items-center gap-4 w-full lg:w-auto justify-between lg:justify-end">
            <div
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded border ${
                isTimerUrgent
                  ? 'bg-[#ba1a1a]/30 border-[#ffdad6]/50 text-[#ffdad6]'
                  : 'bg-[#ffffff]/10 border-[#ffffff]/10 text-white'
              }`}
              aria-live="polite"
            >
              <Timer className={`w-4 h-4 ${isTimerUrgent ? 'text-[#ffdad6]' : 'text-[#c6f26a]'}`} />
              <span className="font-mono text-sm tracking-tight font-medium">
                {interview.timed_mode ? formatTimer(timeRemaining ?? 0) : formatTimer(timeElapsed)}
              </span>
              <span className="text-[10px] font-mono opacity-80">
                {interview.timed_mode ? 'left' : 'elapsed'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setFinishModalOpen(true)}
              className="text-xs font-mono text-[#ffdad6] hover:text-white hover:underline transition-all cursor-pointer font-medium"
            >
              End Interview
            </button>
          </div>
        </div>

        {/* Question Selector Strip (1 to N) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#2c3328]">
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            {questions.map((q, idx) => {
              const isCurrent = idx === currentIndex;
              const status = questionStatuses[q.id] || 'unanswered';
              const isReview = !!markedForReview[q.id];

              let buttonStyle = 'bg-[#2c3328] text-[#80867b] border-[#43483f]/40';
              if (isCurrent) {
                buttonStyle = 'bg-[#c6f26a] text-[#141f00] font-bold border-[#c6f26a] ring-2 ring-white/20';
              } else if (status === 'submitted' || status === 'evaluated') {
                buttonStyle = 'bg-[#181d15] text-[#c6f26a] border-[#c6f26a] font-bold';
              } else if (status === 'skipped') {
                buttonStyle = 'bg-[#3d2522] text-[#ffdad6] border-[#ba1a1a]/60 font-medium';
              } else if (status === 'draft') {
                buttonStyle = 'bg-[#181d15] text-[#dfe4d8] border-[#767871] font-medium';
              }
              if (isReview && !isCurrent) {
                buttonStyle += ' ring-1 ring-[#ffdcc1]';
              }

              return (
                <button
                  key={q.id || idx}
                  type="button"
                  onClick={() => goToQuestion(idx)}
                  className={`w-8 h-8 rounded-lg text-xs font-mono shrink-0 transition-all cursor-pointer border flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-[#c6f26a] ${buttonStyle}`}
                  title={`Question ${idx + 1} (${status}): ${q.topic || ''}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="hidden md:flex items-center gap-3 text-[10px] font-mono text-[#80867b]">
            <span>Submitted: <strong className="text-[#c6f26a]">{submittedCount}</strong></span>
            <span>Draft: <strong className="text-[#dfe4d8]">{draftCount}</strong></span>
            <span>Skipped: <strong className="text-[#ffdad6]">{skippedCount}</strong></span>
            <span>Unanswered: <strong className="text-white">{unansweredCount}</strong></span>
          </div>
        </div>
      </div>

      {/* 2. Question Prompt Card */}
      <div className="w-full bg-[#ffffff] border border-[#c6c7c0] rounded-xl p-6 sm:p-8 shadow-xs mb-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs uppercase text-[#454742] font-semibold tracking-wider flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-[#4b6700]"></span>
            <span>Focus Area: {currentQuestion?.topic || 'General'}</span>
          </span>
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-0.5 rounded font-mono text-[10px] uppercase font-bold border ${
                currentStatus === 'evaluated' || currentStatus === 'submitted'
                  ? 'bg-[#eef7db] text-[#4b6700] border-[#4b6700]/40'
                  : currentStatus === 'skipped'
                    ? 'bg-[#ffdad6] text-[#93000a] border-[#ba1a1a]/30'
                    : currentStatus === 'draft'
                      ? 'bg-[#f0eee5] text-[#1b1c17] border-[#767871]'
                      : 'bg-[#f6f4eb] text-[#767871] border-[#c6c7c0]'
              }`}
            >
              {currentStatus}
            </span>
            <div className="flex items-center gap-1.5 text-xs font-mono text-[#767871]">
              <Terminal className="w-3.5 h-3.5" />
              <span>Q{currentIndex + 1}/{totalQuestions}</span>
            </div>
          </div>
        </div>

        <h2 className="font-display text-xl sm:text-2xl font-bold text-[#1b1c17] tracking-tight max-w-5xl leading-snug">
          {currentQuestion?.question_text}
        </h2>

        {/* Expected Concepts */}
        <div className="flex flex-wrap items-center gap-2 pt-2">
          {currentQuestion?.expected_concepts && currentQuestion.expected_concepts.length > 0 && (
            currentQuestion.expected_concepts.map((concept, idx) => (
              <span
                key={idx}
                className="px-2.5 py-1 bg-[#f0eee5] text-[#1b1c17] font-mono text-[11px] rounded border border-[#c6c7c0]"
              >
                {concept}
              </span>
            ))
          )}

          {currentQuestion?.evaluation_rubric && (
            <span className="px-2.5 py-1 bg-[#eae8df] text-[#454742] font-mono text-[11px] rounded ml-auto flex items-center gap-1.5 font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-[#4b6700]"></span>
              Rubric: {currentQuestion.evaluation_rubric}
            </span>
          )}
        </div>
      </div>

      {/* 3. Textarea / Code Editor Workspace */}
      <div className="w-full bg-[#ffffff] border border-[#c6c7c0] rounded-xl shadow-xs overflow-hidden flex flex-col">
        {/* Editor Sub-Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f6f4eb] px-4 py-2 border-b border-[#c6c7c0]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={switchToWritten}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'written'
                  ? 'bg-[#ffffff] text-[#1b1c17] shadow-xs border border-[#c6c7c0]'
                  : 'text-[#454742] hover:text-[#1b1c17]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Written Explanation</span>
            </button>
            <button
              type="button"
              onClick={switchToSandbox}
              disabled={isCurrentLocked}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 ${
                activeTab === 'sandbox'
                  ? 'bg-[#ffffff] text-[#1b1c17] shadow-xs border border-[#c6c7c0]'
                  : 'text-[#454742] hover:text-[#1b1c17]'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Code / Diagram Sandbox</span>
            </button>
          </div>

          <div className="flex items-center gap-4 text-xs font-mono">
            {currentStatus === 'submitted' || currentStatus === 'evaluated' ? (
              <span className="flex items-center gap-1 text-[#4b6700] font-semibold">
                <Lock className="w-3.5 h-3.5" />
                <span>Answer finalized</span>
              </span>
            ) : saveError ? (
              <span className="flex items-center gap-1 text-[#ba1a1a] font-semibold">
                <CloudOff className="w-3.5 h-3.5" />
                <span>{saveError}</span>
              </span>
            ) : (
              <span className="flex items-center gap-1 text-[#4b6700]">
                <CloudCheck className="w-3.5 h-3.5" />
                <span>
                  {savingAnswer
                    ? 'Saving draft...'
                    : lastSavedTime
                      ? 'Draft saved'
                      : 'Draft auto-save active'}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Text Area */}
        <div className="relative w-full p-5 bg-[#ffffff]">
          <textarea
            aria-label={`Answer for Question ${currentIndex + 1}`}
            disabled={isCurrentLocked}
            className="w-full bg-transparent text-[#1b1c17] font-body text-sm leading-relaxed outline-none resize-none placeholder:text-[#767871] min-h-[240px] disabled:opacity-75 disabled:cursor-not-allowed"
            placeholder="Type your response here. Cover real-world mechanics, trade-offs, constraints, and examples..."
            value={currentAnswer}
            onChange={(e) => handleAnswerChange(e.target.value)}
            onBlur={() => {
              if (!isCurrentLocked && dirtyDraftsRef.current.has(currentQuestion?.id)) {
                saveCurrentAnswer();
              }
            }}
            rows={10}
          />
        </div>

        {/* Word count & telemetry footer */}
        <div className="bg-[#f6f4eb] px-4 py-3 border-t border-[#c6c7c0] flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs text-[#1b1c17] font-semibold bg-[#ffffff] px-2 py-0.5 rounded border border-[#c6c7c0]">
              {wordCount} words
            </span>
            <span className="text-xs text-[#767871]">
              {currentStatus === 'skipped'
                ? '· Marked as skipped — you can still type & submit before ending'
                : wordCount >= 50
                  ? '· Substantive answer depth reached'
                  : '· Provide clear details and examples'}
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono text-[#454742]">
            <span>Navigate freely between questions; drafts auto-save.</span>
          </div>
        </div>
      </div>

      {/* Inline Evaluation Card (shown ONLY after current question is submitted & evaluated) */}
      {currentEvaluation && (currentStatus === 'evaluated' || currentStatus === 'submitted') && (
        <div className="mt-5 p-5 bg-[#eef7db]/60 border border-[#4b6700]/40 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold uppercase text-[#4b6700]">
                Question Evaluated
              </span>
              <span className="font-mono text-sm font-black text-[#1b1c17] bg-[#c6f26a] px-2 py-0.5 rounded">
                {Math.round(currentEvaluation.overall_score ?? 0)} / 100
              </span>
              {currentEvaluation.is_fallback && (
                <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[#f0eee5] text-[#454742] border border-[#c6c7c0]">
                  Offline Calibrated Mode
                </span>
              )}
            </div>
            <p className="text-xs text-[#454742] leading-relaxed">
              {currentEvaluation.feedback}
            </p>
          </div>
          <Link
            to={`/interview/${interview.id}/evaluation/${currentQuestion.id}`}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#1b1c17] text-[#c6f26a] rounded-lg text-xs font-mono font-bold shrink-0 hover:opacity-90"
          >
            <span>View Full Breakdown</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* 4. Action Command Bar */}
      <div className="mt-6 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        {/* Left: Previous & Mark for Review */}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="md"
            onClick={handlePrevious}
            disabled={currentIndex === 0}
            className="gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Previous</span>
          </Button>

          <label className="flex items-center gap-2 cursor-pointer select-none px-3 py-2 rounded-lg hover:bg-[#f6f4eb] border border-transparent hover:border-[#c6c7c0] transition-all">
            <input
              type="checkbox"
              checked={!!markedForReview[currentQuestion?.id]}
              onChange={toggleMarkForReview}
              className="w-4 h-4 rounded border-[#c6c7c0] text-[#1b1c17] accent-[#1b1c17] cursor-pointer"
            />
            <span className="text-xs text-[#454742] font-medium flex items-center gap-1">
              <Flag className="w-3.5 h-3.5 text-[#9c4300]" />
              <span>Mark for Review</span>
            </span>
          </label>
        </div>

        {/* Right: Skip, Submit Answer, Next / Finish */}
        <div className="flex flex-wrap items-center gap-2.5 justify-end">
          {!isCurrentLocked && (
            <>
              <Button
                variant="outline"
                size="md"
                onClick={handleSkipQuestion}
                disabled={skippingQuestion || submittingQuestion}
                className="gap-1.5 cursor-pointer"
              >
                {skippingQuestion ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <SkipForward className="w-4 h-4" />
                )}
                <span>{skippingQuestion ? 'Skipping...' : 'Skip Question'}</span>
              </Button>

              <Button
                variant="secondary"
                size="md"
                onClick={handleSubmitCurrentAnswer}
                disabled={submittingQuestion || skippingQuestion}
                className="gap-1.5 cursor-pointer"
              >
                {submittingQuestion ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>{submittingQuestion ? 'Submitting...' : 'Submit Answer'}</span>
              </Button>
            </>
          )}

          {currentIndex < totalQuestions - 1 ? (
            <Button
              variant="primary"
              size="md"
              onClick={handleNext}
              className="gap-2 cursor-pointer"
            >
              <span>Next Question</span>
              <ArrowRight className="w-4 h-4" />
            </Button>
          ) : (
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                if (!isCurrentLocked && dirtyDraftsRef.current.has(currentQuestion?.id)) {
                  saveCurrentAnswer();
                }
                setFinishModalOpen(true);
              }}
              className="gap-2 bg-[#c6f26a] text-[#141f00] font-bold border-[#4b6700] shadow-md cursor-pointer hover:bg-[#abd551]"
            >
              <span>Submit &amp; Evaluate Interview</span>
              <ArrowRight className="w-4 h-4" />
            </Button>
          )}
        </div>
      </div>

      {/* 5. Finish / End Interview Confirmation Modal */}
      {finishModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="finish-modal-title"
          className="fixed inset-0 bg-[#1b1c17]/60 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <div className="bg-[#ffffff] border border-[#c6c7c0] rounded-2xl p-6 sm:p-8 max-w-lg w-full shadow-2xl">
            <h3 id="finish-modal-title" className="font-display text-xl font-bold text-[#1b1c17] tracking-tight mb-2">
              {timeoutTriggered ? 'Interview Time Expired' : 'Ready to Complete Interview?'}
            </h3>
            <p className="text-xs text-[#454742] leading-relaxed mb-4">
              {timeoutTriggered
                ? 'Your allotted time has ended. All saved answers will now be finalized into your performance report.'
                : 'Ending this session stops the timer, locks further edits, and generates your full performance report.'}
            </p>

            <div className="bg-[#f6f4eb] rounded-xl p-4 border border-[#c6c7c0] mb-4 flex flex-col gap-2 font-mono text-xs">
              <div className="flex justify-between text-[#1b1c17]">
                <span>Total Questions:</span>
                <span className="font-bold">{totalQuestions}</span>
              </div>
              <div className="flex justify-between text-[#4b6700]">
                <span>Submitted / Evaluated:</span>
                <span className="font-bold">{submittedCount}</span>
              </div>
              <div className="flex justify-between text-[#454742]">
                <span>Drafted (Will Auto-Submit):</span>
                <span className="font-bold">{draftCount}</span>
              </div>
              <div className="flex justify-between text-[#9c4300]">
                <span>Skipped Questions:</span>
                <span className="font-bold">{skippedCount}</span>
              </div>
              <div className="flex justify-between text-[#ba1a1a]">
                <span>Unanswered Questions:</span>
                <span className="font-bold">{unansweredCount}</span>
              </div>
            </div>

            {(unansweredCount > 0 || skippedCount > 0) && !timeoutTriggered && (
              <p className="text-[11px] text-[#93000a] bg-[#ffdad6]/50 border border-[#ba1a1a]/30 rounded-lg p-2.5 mb-5">
                Note: You still have {skippedCount} skipped and {unansweredCount} unanswered {skippedCount + unansweredCount === 1 ? 'question' : 'questions'}. They will receive 0 points in the final score.
              </p>
            )}

            <div className="flex items-center justify-end gap-3">
              {!timeoutTriggered && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => setFinishModalOpen(false)}
                  className="cursor-pointer"
                >
                  Continue Answering
                </Button>
              )}
              <Button
                variant="primary"
                size="md"
                onClick={handleFinalSubmit}
                disabled={submittingEvaluation}
                className="cursor-pointer font-bold"
              >
                {submittingEvaluation ? 'Evaluating...' : 'Submit for Final Evaluation'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
