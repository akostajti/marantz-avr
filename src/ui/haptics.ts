/** WKWebView has no `navigator.vibrate`, so the phone app uses the native engine. */
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

export function buzz(kind: 'step' | 'refused') {
  if (!Capacitor.isNativePlatform()) return void navigator.vibrate?.(kind === 'step' ? 10 : 60);
  const done =
    kind === 'step'
      ? Haptics.impact({ style: ImpactStyle.Light })
      : Haptics.notification({ type: NotificationType.Warning });
  void done.catch(() => {});
}
