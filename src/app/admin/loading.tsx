export default function AdminLoading() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex">
      {/* Sidebar skeleton */}
      <aside className="hidden lg:block w-72 h-screen bg-slate-900/95 border-r border-slate-700/50 p-4">
        <div className="flex items-center gap-3 mb-8">
          <div className="w-10 h-10 rounded-xl skeleton" />
          <div className="space-y-2">
            <div className="w-16 h-4 skeleton" />
            <div className="w-24 h-3 skeleton" />
          </div>
        </div>
        <div className="space-y-2">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-10 rounded-xl skeleton" />
          ))}
        </div>
      </aside>

      {/* Main content skeleton */}
      <main className="flex-1 p-6 lg:p-8">
        <div className="flex items-center justify-between mb-8">
          <div className="space-y-2">
            <div className="w-32 h-6 skeleton" />
            <div className="w-48 h-3 skeleton" />
          </div>
          <div className="flex gap-3">
            <div className="w-20 h-10 rounded-xl skeleton" />
            <div className="w-10 h-10 rounded-xl skeleton" />
          </div>
        </div>

        {/* Stat cards skeleton */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="skeleton-card p-6">
              <div className="w-12 h-12 rounded-xl skeleton mb-4" />
              <div className="w-20 h-3 skeleton mb-2" />
              <div className="w-16 h-8 skeleton" />
            </div>
          ))}
        </div>

        {/* Chart area skeleton */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 skeleton-card p-6 h-64" />
          <div className="skeleton-card p-6 h-64" />
        </div>
      </main>
    </div>
  );
}
