export default function App() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-6 text-slate-100">
      <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-10 text-center shadow-2xl shadow-black/40">
        <p className="mb-3 text-xs font-semibold tracking-[0.2em] text-sky-400 uppercase">
          Lume
        </p>
        <h1 className="text-4xl font-bold tracking-tight text-white">
          Hello Reader
        </h1>
        <p className="mt-3 text-sm text-slate-400">
          Your EPUB and Markdown reading workspace is warming up.
        </p>
      </section>
    </main>
  );
}
