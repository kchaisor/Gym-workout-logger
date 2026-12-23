export type ServerConfig = {
  port: number;
  databaseUrl: string | undefined;
  production: boolean;
  liftwrightWebhookUrl: string | undefined;
  liftwrightWebhookSecret: string | undefined;
  liftwrightApiSecret: string | undefined;
};

export function readConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('PORT is not valid');

  const liftwrightWebhookUrl = env.LIFTWRIGHT_WEBHOOK_URL || undefined;
  if (liftwrightWebhookUrl && !/^https?:$/.test(protocolOf(liftwrightWebhookUrl))) {
    // The value may hold a token, so it is not repeated here.
    throw new Error('LIFTWRIGHT_WEBHOOK_URL is not a valid http(s) address');
  }
  return {
    port,
    databaseUrl: env.DATABASE_URL || undefined,
    production: env.NODE_ENV === 'production',
    liftwrightWebhookUrl,
    liftwrightWebhookSecret: env.LIFTWRIGHT_WEBHOOK_SECRET || undefined,
    liftwrightApiSecret: env.LIFTWRIGHT_API_SECRET || undefined,
  };
}

function protocolOf(url: string): string {
  return URL.canParse(url) ? new URL(url).protocol : '';
}
