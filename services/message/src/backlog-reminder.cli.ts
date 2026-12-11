/**
 * Runs the validation backlog reminder once, outside the daily cron.
 *   docker exec -w /app/services/message aris-message node dist/backlog-reminder.cli.js [threshold]
 * Kafka events are skipped: the notifications are stored and sent all the same.
 */
import { PrismaClient } from '@prisma/client';
import { BacklogReminderService, BACKLOG_THRESHOLD } from './services/backlog-reminder.service';
import { NotificationService } from './services/notification.service';
import { createEmailChannel } from './services/channels/email-channel.factory';
import { SmsChannel } from './services/channels/sms.channel';
import { PushChannel } from './services/channels/push.channel';
import { InAppChannel } from './services/channels/in-app.channel';
import { WhatsAppChannel } from './services/channels/whatsapp.channel';
import { TelegramChannel } from './services/channels/telegram.channel';

async function main(): Promise<void> {
  const threshold = process.argv[2] ? Number(process.argv[2]) : BACKLOG_THRESHOLD;
  const prisma = new PrismaClient();
  try {
    const { channel: email, provider } = await createEmailChannel(prisma);
    console.log(`Email provider: ${provider}`);
    const kafka = { send: async () => undefined };
    const notifications = new NotificationService(prisma, kafka as any, {
      email,
      sms: new SmsChannel(),
      push: new PushChannel(),
      inApp: new InAppChannel(),
      whatsapp: new WhatsAppChannel(),
      telegram: new TelegramChannel(),
    });
    const result = await new BacklogReminderService(prisma, notifications).run(threshold);
    console.log(JSON.stringify(result));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
