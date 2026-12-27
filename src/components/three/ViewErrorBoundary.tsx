'use client';

import React from 'react';

/** Keeps the rest of the app working when the 3D view cannot load or draw */
export class ViewErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#f5f6f8] text-xs text-gray-600"
      >
        The 3D view could not load. Your plan is safe.
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-full bg-gray-900 px-4 py-2 font-semibold text-white"
        >
          Reload the page
        </button>
      </div>
    );
  }
}
