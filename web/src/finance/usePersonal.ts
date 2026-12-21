import { useLoad } from '../app/useLoad';
import { fetchPersonal, type PersonalPage } from './personalApi';

export function usePersonal(shown: boolean) {
  return useLoad<PersonalPage>(shown ? fetchPersonal : null, () => false);
}
