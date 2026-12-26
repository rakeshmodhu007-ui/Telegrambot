const http = require('http');
const { Telegraf, Markup } = require('telegraf');

// Render-এর Environment Variables থেকে টোকেন নেবে
const bot = new Telegraf(process.env.BOT_TOKEN);

// অ্যাডমিনের টেলিগ্রাম আইডি (এখানে আপনার নিজের আইডি বসান)
const ADMIN_ID = Number(process.env.ADMIN_ID); // Render-এ ADMIN_ID সেট করুন

// ব্যবধান (মিলিসেকেন্ডে): ৪ সেকেন্ড
const SEND_INTERVAL_MS = 4000;

// ডাটা স্টোর করার জন্য
let targetUsers = new Set();        // যাদের কাছে লিংক যাবে তাদের লিস্ট
let sentToUsers = new Set();        // যাদের ইতিমধ্যে লিংক পাঠানো হয়েছে (স্কিপ করার জন্য)
let sentLinksByUser = new Map();    // ইউজার অনুযায়ী কোন লিংক পাঠানো হয়েছে (userId -> link)
let currentLink = '';               // যে লিংকটি পাঠানো হবে
let isSending = false;              // পাঠানো চালু আছে কি না
let sendInterval = null;            // টাইমার কন্ট্রোল

// ১. মেম্বাররা যখন /start দেবে, তখন তাদের আইডি লিস্টে সেভ হবে
bot.start((ctx) => {
  const userId = ctx.from.id;
  targetUsers.add(userId);

  if (userId === ADMIN_ID) {
    return ctx.reply(
      'স্বাগতম অ্যাডমিন! নিচের প্যানেল থেকে বট কন্ট্রোল করুন:',
      Markup.inlineKeyboard([
        [Markup.button.callback('📊 স্ট্যাটাস দেখুন', 'STATUS')],
        [Markup.button.callback('▶️ ফরোয়ার্ড শুরু করুন', 'START_SEND')],
        [Markup.button.callback('⏹️ ফরোয়ার্ড বন্ধ করুন', 'STOP_SEND')],
        [Markup.button.callback('♻️ হিস্ট্রি রিসেট করুন', 'RESET_HISTORY')]
      ])
    );
  }

  ctx.reply('স্বাগতম! আপনি সফলভাবে যুক্ত হয়েছেন।');
});

// ২. গ্রুপে কেউ মেসেজ দিলে তার আইডিও লিস্টে সেভ হয়ে যাবে
bot.on('message', async (ctx) => {
  const userId = ctx.from.id;
  targetUsers.add(userId);

  // অ্যাডমিন যদি প্রাইভেটে কোনো লিংক বা মেসেজ দেয়, সেটি সেভ হবে
  if (ctx.chat.type === 'private' && userId === ADMIN_ID && ctx.message.text) {
    if (!ctx.message.text.startsWith('/')) {
      currentLink = ctx.message.text.trim();
      ctx.reply(
        `✅ লিংক/মেসেজ সেভ হয়েছে:\n\n${currentLink}\n\nএখন প্যানেল থেকে "ফরোয়ার্ড শুরু করুন" বাটনে চাপ দিন।`
      );
    }
  }
});

// ৩. প্যানেলের বাটন কন্ট্রোল
bot.action('STATUS', (ctx) => {
  if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery('অনুমতি নেই!');
  ctx.answerCbQuery();
  ctx.reply(
    `📊 বর্তমান স্ট্যাটাস:\n` +
    `• মোট মেম্বার: ${targetUsers.size}\n` +
    `• ইতিমধ্যে পাঠানো হয়েছে: ${sentToUsers.size}\n` +
    `• সেভ করা লিংক: ${currentLink ? currentLink : 'নেই'}\n` +
    `• ফরোয়ার্ডিং: ${isSending ? 'চলছে 🟢' : 'বন্ধ আছে 🔴'}`
  );
});

bot.action('STOP_SEND', (ctx) => {
  if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery('অনুমতি নেই!');
  if (sendInterval) {
    clearInterval(sendInterval);
    sendInterval = null;
  }
  isSending = false;
  ctx.answerCbQuery('ফরোয়ার্ডিং বন্ধ করা হয়েছে!');
  ctx.reply('⏹️ অটোমেটিক লিংক ফরোয়ার্ডিং বন্ধ করা হয়েছে।');
});

bot.action('RESET_HISTORY', (ctx) => {
  if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery('অনুমতি নেই!');
  sentToUsers.clear();
  sentLinksByUser.clear();
  ctx.answerCbQuery('হিস্ট্রি রিসেট হয়েছে!');
  ctx.reply('♻️ পাঠানো মেম্বারদের হিস্ট্রি ক্লিয়ার করা হয়েছে। এখন সবাইকে আবার পাঠানো যাবে।');
});

bot.action('START_SEND', async (ctx) => {
  if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery('অনুমতি নেই!');
  if (!currentLink) {
    return ctx.answerCbQuery('আগে একটি লিংক পাঠিয়ে সেভ করুন!', { show_alert: true });
  }
  if (isSending) {
    return ctx.answerCbQuery('এটি ইতিমধ্যেই চলছে!', { show_alert: true });
  }

  const allMembers = Array.from(targetUsers).filter((id) => id !== ADMIN_ID);
  if (allMembers.length === 0) {
    return ctx.answerCbQuery('কোনো মেম্বার পাওয়া যায়নি!', { show_alert: true });
  }

  isSending = true;
  let index = 0;
  let sentCount = 0;
  let skippedCount = 0;

  ctx.answerCbQuery('ফরোয়ার্ডিং শুরু হয়েছে!');
  ctx.reply(
    `▶️ মোট ${allMembers.length} জন মেম্বারের লিস্ট চেক করে প্রতি ৪ সেকেন্ড পর পর পাঠানো শুরু হয়েছে...`
  );

  sendInterval = setInterval(async () => {
    // নতুন কোনো মেম্বার যুক্ত হলে আপডেট লিস্ট নেওয়া
    const liveQueue = Array.from(targetUsers).filter((id) => id !== ADMIN_ID);

    if (index >= liveQueue.length) {
      clearInterval(sendInterval);
      sendInterval = null;
      isSending = false;
      return bot.telegram.sendMessage(
        ADMIN_ID,
        `✅ লিস্টের কাজ শেষ হয়েছে!\n• নতুন পাঠানো হয়েছে: ${sentCount}\n• আগে দেওয়া থাকায় স্কিপ হয়েছে: ${skippedCount}`
      );
    }

    const targetId = liveQueue[index];
    index++;

    // আগে থেকেই এই লিংক পাঠানো হয়ে থাকলে স্কিপ
    const previousLink = sentLinksByUser.get(targetId);
    if (sentToUsers.has(targetId) && previousLink === currentLink) {
      skippedCount++;
      return;
    }

    try {
      await bot.telegram.sendMessage(targetId, currentLink);
      sentToUsers.add(targetId);
      sentLinksByUser.set(targetId, currentLink);
      sentCount++;
    } catch (err) {
      console.log(`User ${targetId}-এ পাঠানো যায়নি:`, err.message);
    }
  }, SEND_INTERVAL_MS);
});

// বট চালু করা
bot.launch(() => console.log('বট সফলভাবে চালু হয়েছে!'))
  .catch((err) => {
    console.error('বট চালু হতে সমস্যা:', err);
    process.exit(1);
  });

// Render web service-এর জন্য একটি পোর্ট খোলা রাখতে হয়
const server = http
  .createServer((req, res) => res.end('OK'))
  .listen(process.env.PORT || 10000, '0.0.0.0');

// সেফ শাটডাউন
process.once('SIGINT', () => {
  server.close();
  bot.stop('SIGINT');
});
process.once('SIGTERM', () => {
  server.close();
  bot.stop('SIGTERM');
});
