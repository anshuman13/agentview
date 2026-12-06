import { Component, type ReactNode } from 'react';
import { view } from '../store/view';
import { reportClientError } from '../api';
import { Button, EmptyState } from '../../ui';

// A crash shows a way back instead of a blank page, and stays inside the part that crashed. With retry, the part renders again
// in place instead of reloading the whole page.
export class Guard extends Component<{ children: ReactNode; retry?: boolean }, { error: string | null }> {
  state = { error: null };
  static getDerivedStateFromError(err: unknown) {
    return { error: String(err) };
  }
  componentDidCatch(err: unknown) {
    reportClientError(err);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <EmptyState
        look="line"
        title={`${this.props.retry ? 'This page hit an error' : 'AgentView hit an error'}: ${this.state.error}${view.skew ? `. ${view.skew}` : ''}`}
        action={
          this.props.retry ? (
            <Button onClick={() => this.setState({ error: null })}>Retry</Button>
          ) : (
            <Button onClick={() => location.reload()}>Reload</Button>
          )
        }
      />
    );
  }
}
