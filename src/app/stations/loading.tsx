export default function StationsLoading() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <div className="text-center mb-12">
          <div className="w-48 h-10 skeleton mx-auto mb-3" />
          <div className="w-72 h-5 skeleton mx-auto" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[...Array(9)].map((_, i) => (
            <div key={i} className="skeleton-card p-6 h-48">
              <div className="flex items-start justify-between mb-4">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-xl skeleton" />
                  <div className="w-14 h-14 rounded-2xl skeleton" />
                </div>
                <div className="w-10 h-10 rounded-full skeleton" />
              </div>
              <div className="w-32 h-5 skeleton mb-2" />
              <div className="w-full h-3 skeleton mb-4" />
              <div className="flex gap-2">
                <div className="w-20 h-6 rounded-full skeleton" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
