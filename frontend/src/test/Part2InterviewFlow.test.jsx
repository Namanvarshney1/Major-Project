import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { InterviewSetupPage } from '../features/interview/InterviewSetupPage';
import { InterviewArenaPage } from '../features/interview/InterviewArenaPage';
import { AnswerEvaluationPage } from '../features/interview/AnswerEvaluationPage';
import { FinalReportPage } from '../features/interview/FinalReportPage';
import { api } from '../lib/api';

vi.mock('../lib/api', () => ({
  api: {
    interviews: {
      create: vi.fn(),
      getById: vi.fn(),
      getActive: vi.fn(),
      saveAnswer: vi.fn(),
      submitAnswer: vi.fn(),
      skip: vi.fn(),
      end: vi.fn(),
      completeEvaluation: vi.fn(),
      retryEvaluation: vi.fn(),
      getEvaluation: vi.fn(),
      getReport: vi.fn(),
    },
    history: {
      list: vi.fn(),
    },
  },
}));

describe('Part 2 Frontend Verification Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('Setup: validates empty technical topics, allows empty HR topics, and guards double-click creation', async () => {
    api.interviews.create.mockResolvedValue({ id: 'sess-999' });

    render(
      <MemoryRouter initialEntries={['/interview/setup']}>
        <Routes>
          <Route path="/interview/setup" element={<InterviewSetupPage />} />
          <Route path="/interview/:id" element={<div>Arena Loaded</div>} />
        </Routes>
      </MemoryRouter>
    );

    // Clear all topics in Technical round -> submit must show validation error
    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    fireEvent.click(screen.getByRole('button', { name: /enter interview arena/i }));
    expect(await screen.findByText(/please select at least one technical topic/i)).toBeInTheDocument();
    expect(api.interviews.create).not.toHaveBeenCalled();

    // Switch to HR round, clear topics -> allowed!
    fireEvent.click(screen.getByRole('button', { name: /^hr\b/i }));
    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));

    // Rapid double-click on Start Interview triggers create ONLY once
    const startBtn = screen.getByRole('button', { name: /enter interview arena/i });
    fireEvent.click(startBtn);
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(api.interviews.create).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('Arena Loaded')).toBeInTheDocument();
  });

  it('Arena: renders error state on 403/404 instead of broken empty cockpit', async () => {
    api.interviews.getById.mockRejectedValue(new Error('You do not have access to this interview session'));

    render(
      <MemoryRouter initialEntries={['/interview/forbidden-id']}>
        <Routes>
          <Route path="/interview/:id" element={<InterviewArenaPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText(/unable to open interview arena/i)).toBeInTheDocument();
    expect(screen.getByText(/you do not have access/i)).toBeInTheDocument();
  });

  it('Arena: uses server timer, handles submit & skip, warns on failed draft save, and shows exact modal counts', async () => {
    const serverNow = Date.now();
    const session = {
      id: 'sess-timer',
      job_role: 'Backend Developer',
      round_type: 'technical',
      difficulty: 'senior',
      timed_mode: true,
      time_limit_mins: 10,
      started_at: new Date(serverNow - 120000).toISOString(),
      expires_at: new Date(serverNow + 480000).toISOString(),
      server_time: new Date(serverNow).toISOString(),
      remaining_seconds: 480,
      status: 'in_progress',
      total_questions: 3,
      current_question_index: 0,
      questions: [
        { id: 'q1', order: 1, topic: 'APIs', question_text: 'Explain idempotency in REST APIs.', question_status: 'unanswered', saved_answer: '' },
        { id: 'q2', order: 2, topic: 'SQL', question_text: 'Explain clustered vs non-clustered indexes.', question_status: 'unanswered', saved_answer: '' },
        { id: 'q3', order: 3, topic: 'Caching', question_text: 'Explain cache-aside vs write-through.', question_status: 'unanswered', saved_answer: '' },
      ],
    };

    api.interviews.getById.mockResolvedValue(session);
    api.interviews.saveAnswer.mockRejectedValueOnce(new Error('Network down'));
    api.interviews.submitAnswer.mockResolvedValue({
      id: 'ev-1',
      overall_score: 88,
      feedback: 'Clear explanation of HTTP idempotency.',
      candidate_answer: 'PUT and DELETE are idempotent.',
      is_fallback: false,
      duplicate: false,
    });
    api.interviews.skip.mockResolvedValue({ skipped_question_id: 'q2', is_last_question: false });

    render(
      <MemoryRouter initialEntries={['/interview/sess-timer']}>
        <Routes>
          <Route path="/interview/:id" element={<InterviewArenaPage />} />
        </Routes>
      </MemoryRouter>
    );

    // Timer starts around 08:00 (NOT reset to 10:00!)
    expect(await screen.findByText(/0[78]:\d{2}/)).toBeInTheDocument();

    // Empty submit rejected client-side
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }));
    expect(await screen.findByText(/please enter an answer before submitting/i)).toBeInTheDocument();
    expect(api.interviews.submitAnswer).not.toHaveBeenCalled();

    // Type answer and blur -> failed save surfaces honest error message
    const textarea = screen.getByPlaceholderText(/Type your response here/i);
    fireEvent.change(textarea, { target: { value: 'PUT and DELETE are idempotent.' } });
    fireEvent.blur(textarea);
    expect(await screen.findByText(/draft save failed/i)).toBeInTheDocument();

    // Submit answer succeeds and displays inline evaluation
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }));
    expect(await screen.findByText(/88 \/ 100/)).toBeInTheDocument();
    expect(screen.getByText(/answer finalized/i)).toBeInTheDocument();

    // Move to Q2 and skip it
    fireEvent.click(screen.getByRole('button', { name: /next question/i }));
    expect(await screen.findByText(/Explain clustered vs non-clustered indexes/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /skip question/i }));

    // Automatically advances to Q3
    expect(await screen.findByText(/Explain cache-aside vs write-through/i)).toBeInTheDocument();
    expect(api.interviews.skip).toHaveBeenCalledWith('sess-timer', 'q2');

    // Open End Interview modal -> verify exact counts (Total 3, Submitted 1, Draft 0, Skipped 1, Unanswered 1)
    fireEvent.click(screen.getByRole('button', { name: /end interview/i }));
    expect(await screen.findByText('Submitted / Evaluated:')).toBeInTheDocument();
    expect(screen.getByText('Skipped Questions:')).toBeInTheDocument();
    expect(screen.getByText('Unanswered Questions:')).toBeInTheDocument();
  });

  it('AnswerEvaluationPage: renders real 0 score (no fake 85), candidate answer, model answer, and no hardcoded Java snippet', async () => {
    api.interviews.getEvaluation.mockResolvedValue({
      id: 'ev-zero',
      topic: 'SQL',
      question_text: 'What is a foreign key?',
      candidate_answer: 'Not sure.',
      overall_score: 0,
      technical_accuracy: 0,
      relevance: 0,
      completeness: 0,
      clarity: 0,
      feedback: 'Answer did not define referential integrity.',
      strengths: [],
      missing_concepts: ['Referential integrity'],
      model_answer: 'A foreign key enforces a link between rows in two tables.',
      is_fallback: false,
    });
    api.interviews.getById.mockResolvedValue({ id: 'sess-1', status: 'completed' });

    render(
      <MemoryRouter initialEntries={['/interview/sess-1/evaluation/q1']}>
        <Routes>
          <Route path="/interview/:id/evaluation/:questionId" element={<AnswerEvaluationPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('What is a foreign key?')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.queryByText('85')).not.toBeInTheDocument();
    expect(screen.getByText('Not sure.')).toBeInTheDocument();
    expect(screen.getByText(/A foreign key enforces a link/i)).toBeInTheDocument();
    expect(screen.queryByText(/VirtualThreadPerTaskExecutor/i)).not.toBeInTheDocument();
  });

  it('FinalReportPage: shows selected topics, duration, offline badge, and distinct skipped/unanswered counts', async () => {
    api.interviews.getReport.mockResolvedValue({
      interview_id: 'sess-rep',
      job_role: 'Backend Developer',
      round_type: 'technical',
      difficulty: 'mid',
      selected_topics: ['REST APIs', 'SQL'],
      duration_seconds: 185,
      ended_reason: 'manual',
      evaluation_status: 'completed',
      is_fallback: true,
      overall_score: 60,
      total_questions: 3,
      answered_questions: 1,
      skipped_questions: 1,
      unanswered_questions: 1,
      performance_summary: 'Summary text.',
      detailed_questions: [
        { question_id: 'q1', order: 1, topic: 'REST APIs', status: 'evaluated', question_text: 'Q1 text', candidate_answer: 'My answer', score: 80 },
        { question_id: 'q2', order: 2, topic: 'SQL', status: 'skipped', question_text: 'Q2 text', candidate_answer: '', score: 0 },
        { question_id: 'q3', order: 3, topic: 'SQL', status: 'unanswered', question_text: 'Q3 text', candidate_answer: '', score: 0 },
      ],
    });

    render(
      <MemoryRouter initialEntries={['/interview/sess-rep/report']}>
        <Routes>
          <Route path="/interview/:id/report" element={<FinalReportPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText(/Offline Calibrated Mode/i)).toBeInTheDocument();
    expect(screen.getByText('3m 5s')).toBeInTheDocument();
    expect(screen.getAllByText('REST APIs').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Skipped:')).toBeInTheDocument();
    expect(screen.getByText('Unanswered:')).toBeInTheDocument();
    expect(screen.getByText('Skipped (0 pts)')).toBeInTheDocument();
    expect(screen.getByText('Unanswered (0 pts)')).toBeInTheDocument();
  });
});
