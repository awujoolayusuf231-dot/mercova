import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode; title: string };
type State = { failed: boolean };

export default class RouteErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Mercova route rendering failed:', error, info.componentStack);
  }

  render() {
    if (this.state.failed) {
      return <main className="grid min-h-screen place-items-center bg-[#f7f7f8] px-4 py-12 text-[#191919]">
        <section className="w-full max-w-lg rounded-3xl bg-white p-8 text-center shadow-sm">
          <p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">MERCOVA</p>
          <h1 className="mt-3 text-2xl font-black">{this.props.title}</h1>
          <p className="mt-3 text-sm leading-6 text-[#777]">A display error interrupted this page. Your order records remain saved. Refresh the page to try again, or return to your seller workspace.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => window.location.reload()} className="rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white">Refresh page</button>
            <a href="/seller" className="rounded-full border border-black/10 px-5 py-3 text-xs font-bold">Seller workspace</a>
          </div>
        </section>
      </main>;
    }
    return this.props.children;
  }
}
