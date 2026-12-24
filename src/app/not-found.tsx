import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 flex items-center justify-center px-4">
      <div className="text-center max-w-md">
        <div className="w-24 h-24 rounded-full bg-slate-800/50 border border-slate-700/50 flex items-center justify-center mx-auto mb-6">
          <span className="text-5xl font-bold text-white/20">404</span>
        </div>
        <h1 className="text-3xl font-bold text-white mb-3">Page Not Found</h1>
        <p className="text-slate-400 mb-8">
          The page you&apos;re looking for doesn&apos;t exist or has been moved.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link
            href="/"
            className="px-6 py-3 bg-gradient-to-r from-blue-500 to-purple-600 text-white font-medium rounded-xl hover:opacity-90 transition-opacity"
          >
            Go Home
          </Link>
          <Link
            href="/track"
            className="px-6 py-3 bg-slate-800/50 border border-slate-700/50 text-white font-medium rounded-xl hover:bg-slate-800 transition-colors"
          >
            Track Certificate
          </Link>
        </div>
        <p className="text-slate-600 text-sm mt-8">
          AMASI Convocation 2026
        </p>
      </div>
    </div>
  );
}
