'use client';

import { ReactNode } from 'react';

interface GlassCardProps {
  children: ReactNode;
  className?: string;
  hover?: boolean;
  glow?: 'blue' | 'purple' | 'green' | 'amber' | 'cyan';
  onClick?: () => void;
}

const glowColors = {
  blue: 'hover:shadow-blue-500/10 hover:border-blue-500/30',
  purple: 'hover:shadow-purple-500/10 hover:border-purple-500/30',
  green: 'hover:shadow-green-500/10 hover:border-green-500/30',
  amber: 'hover:shadow-amber-500/10 hover:border-amber-500/30',
  cyan: 'hover:shadow-cyan-500/10 hover:border-cyan-500/30',
};

export default function GlassCard({ children, className = '', hover = false, glow, onClick }: GlassCardProps) {
  const baseClasses = 'bg-slate-800/50 backdrop-blur-sm border border-slate-700/50 rounded-2xl';
  const hoverClasses = hover ? 'transition-all duration-300 hover:border-slate-600 hover:bg-slate-800/70 cursor-pointer' : '';
  const glowClasses = glow ? `transition-all duration-300 hover:shadow-lg ${glowColors[glow]}` : '';

  return (
    <div
      className={`${baseClasses} ${hoverClasses} ${glowClasses} ${className}`}
      onClick={onClick}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      {children}
    </div>
  );
}
