import { launchProfile, openMac, ownProfile } from './launch.js';

export { ownProfile };

export function openInChrome(url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  if (ownProfile()) return launchProfile(url);
  openMac('open in chrome', process.platform === 'darwin' ? ['-a', 'Google Chrome', url] : [url]);
}
