export default function TrackLoading() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="text-center mb-8">
        <div className="w-64 h-8 skeleton mx-auto mb-3" />
        <div className="w-80 h-4 skeleton mx-auto" />
      </div>

      <div className="flex flex-col lg:flex-row gap-6">
        <div className="flex-1 min-w-0">
          {/* Search skeleton */}
          <div className="skeleton-card p-6 mb-6">
            <div className="flex gap-3">
              <div className="flex-1 h-12 rounded-xl skeleton" />
              <div className="w-24 h-12 rounded-xl skeleton" />
            </div>
          </div>
        </div>

        {/* Sidebar skeleton */}
        <div className="hidden lg:block w-80 shrink-0">
          <div className="skeleton-card p-5 space-y-4">
            <div className="w-28 h-5 skeleton" />
            <div className="w-full h-3 skeleton" />
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-16 rounded-xl skeleton" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
