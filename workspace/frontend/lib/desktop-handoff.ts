const LAUNCHER_UA_TAG = 'OpenAgentsLauncher';

export function isLauncherView(): boolean {
  return (
    typeof navigator !== 'undefined' && navigator.userAgent.includes(LAUNCHER_UA_TAG)
  );
}
