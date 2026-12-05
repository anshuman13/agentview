import { useLoad } from '../app/useLoad';
import { fetchPersonal, type PersonalPage } from './personalApi';

// My finances, read only while the view is shown; hidden it sends no request.
export function usePersonal(shown: boolean) {
  return useLoad<PersonalPage>(shown ? fetchPersonal : null, () => false);
}
