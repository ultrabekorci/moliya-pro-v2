import { dispatch } from '@/server/rpc';
import type { AppStatus, AuthOptions } from '@/shared/api';

/** Kirish sahifalari uchun maxfiy bo'lmagan boshlang'ich holat. */
export async function authPageData(): Promise<{ status: AppStatus; options: AuthOptions }> {
  const [statusResponse, optionsResponse] = await Promise.all([
    dispatch({ method: 'app.status', params: {} }),
    dispatch({ method: 'auth.options', params: {} }),
  ]);

  return {
    status: statusResponse.ok
      ? (statusResponse.data as AppStatus)
      : { signUpEnabled: true, appName: 'Moliya-Pro' },
    options: optionsResponse.ok
      ? (optionsResponse.data as AuthOptions)
      : {
          password: true,
          google: false,
          telegram: false,
          telegramBotUsername: null,
          telegramMiniApp: false,
          emailEnabled: false,
        },
  };
}
