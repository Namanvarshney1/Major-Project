import React, { useState, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../lib/authContext';
import { api } from '../../lib/api';
import {
  ChevronRight,
  Zap,
  User,
  Settings,
  Award,
  LogOut,
  ShieldCheck,
  Menu,
  Flame,
  CheckCircle2,
  Circle,
} from 'lucide-react';
import { Button } from '../ui/Button';

function formatStreakLabel(days) {
  if (!days || days <= 0) return 'Start Your Streak';
  return days === 1 ? '1 Day Streak' : `${days} Days Streak`;
}

export const Header = ({ onMenuClick }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [streakOpen, setStreakOpen] = useState(false);
  const [streakStats, setStreakStats] = useState(null);
  const dropdownRef = useRef(null);
  const streakRef = useRef(null);

  const getBreadcrumbTitle = () => {
    const path = location.pathname;
    if (path.includes('/interview/arena')) return 'Interview Arena';
    if (path.includes('/interview/setup')) return 'Configure Session';
    if (path.includes('/interview/report') || path.includes('/report')) return 'Performance Report';
    if (path.includes('/coach')) return 'AI Coach';
    if (path.includes('/analytics/dna') || path.includes('/dna')) return 'Interview DNA';
    if (path.includes('/analytics/skill-tree') || path.includes('/skill-tree')) return 'Skill Tree';
    if (path.includes('/history')) return 'Session History';
    if (path.includes('/learning')) return 'Learning Centre';
    if (path.includes('/achievements')) return 'Achievements';
    if (path.includes('/settings') || path.includes('/profile')) return 'Account Settings';
    return 'Overview';
  };

  useEffect(() => {
    let cancelled = false;
    if (!user) return;
    api.gamification
      .getStreak()
      .then((res) => {
        if (!cancelled && res) setStreakStats(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, location.pathname]);

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
      if (streakRef.current && !streakRef.current.contains(e.target)) {
        setStreakOpen(false);
      }
    };

    const handleEscapeKey = (e) => {
      if (e.key === 'Escape') {
        setDropdownOpen(false);
        setStreakOpen(false);
      }
    };

    if (dropdownOpen || streakOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('keydown', handleEscapeKey);
    }

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscapeKey);
    };
  }, [dropdownOpen, streakOpen]);

  const handleLogout = async () => {
    setDropdownOpen(false);
    await logout();
    navigate('/login');
  };

  const handleNavigate = (path) => {
    setDropdownOpen(false);
    navigate(path);
  };

  const initials = user?.name
    ? user.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
    : 'PP';

  const currentStreak = streakStats?.current_streak ?? 0;
  const longestStreak = streakStats?.longest_streak ?? 0;

  return (
    <header className="fixed top-0 left-0 lg:left-72 right-0 h-16 bg-[#ffffff]/90 backdrop-blur-md border-b border-[#c6c7c0] z-40 flex items-center justify-between px-4 sm:px-6 lg:px-8 select-none">
      {/* Left: Mobile Menu & Breadcrumbs */}
      <div className="flex items-center gap-3 sm:gap-6 min-w-0">
        {onMenuClick && (
          <button
            type="button"
            onClick={onMenuClick}
            aria-label="Open navigation menu"
            className="lg:hidden p-2 -ml-1 text-[#454742] hover:text-[#1b1c17] rounded-lg hover:bg-[#f0eee5] cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}
        <div className="flex items-center gap-1.5 text-xs text-[#454742] truncate">
          <span className="font-semibold text-[#1b1c17]">PrepPulse</span>
          <ChevronRight className="w-3.5 h-3.5 text-[#767871] shrink-0" />
          <span className="text-[#767871] truncate">{getBreadcrumbTitle()}</span>
        </div>
      </div>

      {/* Right: Functional Streak & Actions */}
      <div className="flex items-center gap-3 sm:gap-4">
        {/* Interactive Streak Pill & Popover */}
        <div className="relative" ref={streakRef}>
          <button
            type="button"
            onClick={() => setStreakOpen((prev) => !prev)}
            aria-expanded={streakOpen}
            aria-label="Daily Practice Streak"
            className={`hidden sm:flex items-center gap-1.5 px-3 py-1 border rounded-full shadow-xs transition-colors cursor-pointer ${
              currentStreak > 0
                ? 'border-[#4b6700] bg-[#ffffff] text-[#4b6700] hover:bg-[#f6f4eb]'
                : 'border-[#c6c7c0] bg-[#f6f4eb] text-[#454742] hover:border-[#1b1c17]'
            }`}
          >
            <Flame className={`w-3.5 h-3.5 ${currentStreak > 0 ? 'text-[#4b6700]' : 'text-[#767871]'}`} />
            <span className="font-mono text-xs font-semibold tracking-tight uppercase">
              {formatStreakLabel(currentStreak)}
            </span>
          </button>

          {streakOpen && (
            <div className="absolute right-0 mt-2 w-72 bg-[#ffffff] border border-[#c6c7c0] rounded-xl shadow-lg p-4 z-50 space-y-3 text-left">
              <div className="flex items-center justify-between border-b border-[#e4e3da] pb-2.5">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#767871] block">
                    Practice Streak
                  </span>
                  <span className="text-sm font-bold text-[#1b1c17]">
                    {currentStreak === 1 ? '1 Day' : `${currentStreak} Days`} Current
                  </span>
                </div>
                <div className="text-right">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#767871] block">
                    Longest
                  </span>
                  <span className="text-sm font-mono font-bold text-[#4b6700]">
                    {longestStreak === 1 ? '1 Day' : `${longestStreak} Days`}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-[#454742]">Today&apos;s Status:</span>
                <span className={`font-mono font-semibold ${streakStats?.practiced_today ? 'text-[#4b6700]' : 'text-[#767871]'}`}>
                  {streakStats?.practiced_today ? 'Practiced Today' : 'Not Practiced Yet'}
                </span>
              </div>

              {Array.isArray(streakStats?.recent_days) && streakStats.recent_days.length > 0 && (
                <div className="space-y-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#767871] block">
                    Last 7 Days (UTC)
                  </span>
                  <div className="grid grid-cols-7 gap-1">
                    {streakStats.recent_days.map((d) => (
                      <div
                        key={d.date}
                        title={`${d.date}: ${d.questions_completed} evaluated`}
                        className={`flex flex-col items-center py-1.5 rounded border text-[10px] font-mono ${
                          d.practiced
                            ? 'bg-[#c6f26a]/40 border-[#4b6700] text-[#141f00] font-bold'
                            : 'bg-[#f6f4eb] border-[#e4e3da] text-[#767871]'
                        }`}
                      >
                        {d.practiced ? (
                          <CheckCircle2 className="w-3 h-3 text-[#4b6700] mb-0.5" />
                        ) : (
                          <Circle className="w-3 h-3 text-[#c6c7c0] mb-0.5" />
                        )}
                        <span>{d.date.slice(8)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[11px] text-[#767871] leading-relaxed border-t border-[#e4e3da] pt-2">
                {streakStats?.policy ||
                  'Complete at least 1 evaluated interview answer per UTC day to build and maintain your streak.'}
              </p>
            </div>
          )}
        </div>

        {/* Quick Start Button */}
        <Button variant="primary" size="sm" onClick={() => navigate('/interview/setup')}>
          <Zap className="w-4 h-4 fill-current" />
          <span>Quick Start</span>
        </Button>

        {/* User Profile Menu with Functional Dropdown */}
        <div className="relative" ref={dropdownRef}>
          <button
            onClick={() => setDropdownOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={dropdownOpen}
            aria-label="User Profile Menu"
            className="flex items-center gap-2 p-1 rounded-full hover:ring-2 hover:ring-[#c6f26a] transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#1b1c17]"
          >
            <div className="w-8 h-8 rounded-full bg-[#1b1c17] text-[#c6f26a] flex items-center justify-center font-bold text-xs ring-1 ring-[#c6c7c0] shadow-xs">
              {initials}
            </div>
          </button>

          {dropdownOpen && (
            <div
              role="menu"
              aria-label="Account options"
              className="absolute right-0 mt-2 w-60 bg-[#ffffff] border border-[#c6c7c0] rounded-xl shadow-lg py-2 z-50 animate-in fade-in zoom-in-95 duration-100"
            >
              {/* User Identity Header */}
              <div className="px-4 py-3 border-b border-[#e4e3da] bg-[#fbf9f0]/60">
                <p className="text-xs font-bold text-[#1b1c17] truncate">
                  {user?.name || 'PrepPulse Candidate'}
                </p>
                <p className="text-[11px] font-mono text-[#767871] truncate mt-0.5">
                  {user?.email || ''}
                </p>
                {user?.profile?.target_role && (
                  <div className="mt-2 inline-flex items-center gap-1.5 px-2 py-0.5 bg-[#f0eee5] text-[#4b6700] rounded text-[10px] font-mono font-medium border border-[#c6c7c0]">
                    <ShieldCheck className="w-3 h-3 text-[#4b6700]" />
                    <span className="truncate max-w-[180px]">{user.profile.target_role}</span>
                  </div>
                )}
              </div>

              {/* Menu Actions */}
              <div className="py-1">
                <button
                  role="menuitem"
                  onClick={() => handleNavigate('/profile')}
                  className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-[#1b1c17] hover:bg-[#f6f4eb] transition-colors text-left cursor-pointer"
                >
                  <User className="w-4 h-4 text-[#767871]" />
                  <span>Profile</span>
                </button>

                <button
                  role="menuitem"
                  onClick={() => handleNavigate('/settings')}
                  className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-[#1b1c17] hover:bg-[#f6f4eb] transition-colors text-left cursor-pointer"
                >
                  <Settings className="w-4 h-4 text-[#767871]" />
                  <span>Settings</span>
                </button>

                <button
                  role="menuitem"
                  onClick={() => handleNavigate('/achievements')}
                  className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-[#1b1c17] hover:bg-[#f6f4eb] transition-colors text-left cursor-pointer"
                >
                  <Award className="w-4 h-4 text-[#767871]" />
                  <span>Achievements</span>
                </button>
              </div>

              {/* Logout Divider & Action */}
              <div className="pt-1 border-t border-[#e4e3da]">
                <button
                  role="menuitem"
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-[#ba1a1a] hover:bg-[#ffdad6]/40 transition-colors text-left cursor-pointer font-medium"
                >
                  <LogOut className="w-4 h-4 text-[#ba1a1a]" />
                  <span>Logout</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
