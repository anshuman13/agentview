import { apiUrl, fetchJson, postJson } from '../app/api';
import type { PlanItem, Receipt, Trip, TravelData } from '../../../shared/finance/travel';

export const fetchTravel = () => fetchJson<TravelData>(apiUrl('/api/travel'));
export const saveTrip = (t: {
  id?: string;
  name: string;
  from: string;
  to: string;
  notes?: string;
  plan?: (Partial<PlanItem> & Pick<PlanItem, 'title' | 'day'>)[];
}) => postJson<Trip>('/api/travel/trip', t);
export const setCheck = (trip: string, id: string, done: boolean) => postJson('/api/travel/check', { trip, id, done });
export const saveHome = (home: string) => postJson<{ home: string }>('/api/travel/home', { home });
export const scanCalendar = () => postJson<{ added: number; updated: number }>('/api/travel/scan', {});
export const deleteTrip = (id: string) => postJson('/api/travel/trip/delete', { id });
export const updateReceipt = (r: Partial<Receipt> & { id: string }) =>
  postJson<Receipt>('/api/travel/receipt/update', r);
export const deleteReceipt = (id: string) => postJson('/api/travel/receipt/delete', { id });
// An empty trip files the receipt by its date.
export const uploadReceipt = (trip: string, f: Blob, name: string) =>
  fetchJson<Receipt>(apiUrl(`/api/travel/receipt?trip=${encodeURIComponent(trip)}&name=${encodeURIComponent(name)}`), {
    method: 'POST',
    headers: { 'content-type': f.type || 'application/octet-stream' },
    body: f,
  });
export const receiptUrl = (id: string) => apiUrl(`/api/travel/file?id=${encodeURIComponent(id)}`);
export const exportUrl = (trip: string) => apiUrl(`/api/travel/export?trip=${encodeURIComponent(trip)}`);
