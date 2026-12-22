// Why a request to a provider failed, when it may work a little later. No status: there was no answer at all.
export function passingFailure(status: number | null | undefined) {
  if (status == null) return 'connection failed';
  if (status === 429) return 'too many requests';
  if (status === 503 || status === 529) return 'the provider is overloaded';
  return status >= 500 ? 'server error' : undefined;
}
