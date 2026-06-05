const TelegramBot = require('node-telegram-bot-api');

// ===== CONFIG =====
const BOT_TOKEN = '8644249874:AAFKezcf4Djnv6olATdXv32TsLRwN5tSpA4';
const ADMIN_ID = 5187619975;

const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// ===== DATA STORAGE =====
// In production, replace with a real database (e.g. SQLite, MongoDB)
const hiddenUsers = new Set();      // کاربرانی که نام کاربری رو مخفی کردن
const bannedUsers = new Set();      // کاربران بن‌شده
const messageMap = new Map();       // map: admin reply msgId -> user chatId
const recentMessages = new Map();   // برای تشخیص اسپم: userId -> [{text, count}]

// ===== HELPERS =====
function isAdmin(userId) {
  return userId === ADMIN_ID;
}

function isBanned(userId) {
  return bannedUsers.has(userId);
}

function isHidden(userId) {
  return hiddenUsers.has(userId);
}

// بررسی اسپم: اگه یه پیام ۱۰ بار تکراری فرستاده شد، بن کن
function checkSpam(userId, messageSignature) {
  if (!recentMessages.has(userId)) {
    recentMessages.set(userId, []);
  }
  const msgs = recentMessages.get(userId);
  
  // پیدا کردن پیام تکراری
  const existing = msgs.find(m => m.sig === messageSignature);
  if (existing) {
    existing.count++;
    if (existing.count >= 10) {
      bannedUsers.add(userId);
      recentMessages.delete(userId);
      return true; // banned
    }
  } else {
    msgs.push({ sig: messageSignature, count: 1 });
    // نگه داشتن فقط ۲۰ پیام اخیر
    if (msgs.length > 20) msgs.shift();
  }
  return false;
}

// ساخت signature از پیام برای تشخیص تکراری
function getMessageSignature(msg) {
  if (msg.text) return 'text:' + msg.text;
  if (msg.photo) return 'photo:' + msg.photo[msg.photo.length - 1].file_id;
  if (msg.voice) return 'voice:' + msg.voice.file_id;
  if (msg.audio) return 'audio:' + msg.audio.file_id;
  if (msg.video) return 'video:' + msg.video.file_id;
  if (msg.document) return 'doc:' + msg.document.file_id;
  if (msg.sticker) return 'sticker:' + msg.sticker.file_id;
  if (msg.animation) return 'anim:' + msg.animation.file_id;
  if (msg.video_note) return 'vidnote:' + msg.video_note.file_id;
  return 'unknown:' + Date.now();
}

// ارسال پیام کاربر به ادمین بدون forward
async function relayToAdmin(msg, userId) {
  const hidden = isHidden(userId);
  let senderLabel;

  if (hidden) {
    senderLabel = '👤 Anonymous User';
  } else {
    const name = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ');
    const username = msg.from.username ? ` (@${msg.from.username})` : '';
    senderLabel = `👤 ${name}${username}`;
  }

  // ارسال پیام به روش copy (نه forward) تا مشخصات کاربر لو نره
  let sentMsg;

  try {
    // ارسال label به ادمین
    const labelMsg = await bot.sendMessage(ADMIN_ID, `${senderLabel}:`);

    // copy پیام بدون forward
    sentMsg = await bot.copyMessage(ADMIN_ID, userId, msg.message_id);

    // ذخیره map برای reply ادمین
    messageMap.set(sentMsg.message_id, userId);
    // هم label هم copy رو map میکنیم
    messageMap.set(labelMsg.message_id + '_label', userId);

  } catch (e) {
    console.error('Error relaying message:', e.message);
  }

  return sentMsg;
}

// ارسال جواب ادمین به کاربر بدون نشون دادن مشخصات ادمین
async function relayToUser(adminMsg, targetUserId) {
  try {
    await bot.copyMessage(targetUserId, ADMIN_ID, adminMsg.message_id);
  } catch (e) {
    console.error('Error relaying to user:', e.message);
  }
}

// ===== /start =====
bot.onText(/\/start/, async (msg) => {
  const userId = msg.from.id;

  if (isAdmin(userId)) return; // برای ادمین /start کار نمیکنه

  // پیام خوشامدگویی
  await bot.sendMessage(userId, 'This ocean will send you massage');

  // دکمه مخفی کردن نام کاربری (روی قسمت تایپ - reply_keyboard)
  const keyboard = {
    keyboard: [[{ text: '🙈 Hide Username' }]],
    resize_keyboard: true,
    one_time_keyboard: false
  };
  await bot.sendMessage(userId, '⚙️ Settings', { reply_markup: keyboard });
});

// ===== دکمه Hide Username =====
bot.onText(/^🙈 Hide Username$/, async (msg) => {
  const userId = msg.from.id;
  if (isAdmin(userId)) return;

  hiddenUsers.add(userId);

  // حذف دکمه بعد از زدن
  await bot.sendMessage(userId, '✅ Your username is now hidden.', {
    reply_markup: { remove_keyboard: true }
  });
});

// ===== /ban =====
bot.onText(/\/ban(?:\s+@?(\S+))?/, async (msg, match) => {
  if (!isAdmin(msg.from.id)) return;

  // اگه روی پیامی reply شده
  if (msg.reply_to_message) {
    const replyMsgId = msg.reply_to_message.message_id;
    const targetUserId = messageMap.get(replyMsgId);
    if (targetUserId) {
      bannedUsers.add(targetUserId);
      await bot.sendMessage(ADMIN_ID, `✅ User banned.`);
    } else {
      await bot.sendMessage(ADMIN_ID, `❌ Could not identify user.`);
    }
    return;
  }

  // /ban @username
  if (match[1]) {
    const username = match[1].replace('@', '');
    // جستجو در map برای پیدا کردن userId از username
    // چون تلگرام مستقیم userId رو از username نمیده، باید از cache استفاده کنیم
    const foundId = findUserIdByUsername(username);
    if (foundId) {
      bannedUsers.add(foundId);
      await bot.sendMessage(ADMIN_ID, `✅ @${username} banned.`);
    } else {
      await bot.sendMessage(ADMIN_ID, `❌ Username @${username} not found in cache.`);
    }
  }
});

// ===== /unban =====
bot.onText(/\/unban(?:\s+@?(\S+))?/, async (msg, match) => {
  if (!isAdmin(msg.from.id)) return;

  if (msg.reply_to_message) {
    const replyMsgId = msg.reply_to_message.message_id;
    const targetUserId = messageMap.get(replyMsgId);
    if (targetUserId) {
      bannedUsers.delete(targetUserId);
      await bot.sendMessage(ADMIN_ID, `✅ User unbanned.`);
    } else {
      await bot.sendMessage(ADMIN_ID, `❌ Could not identify user.`);
    }
    return;
  }

  if (match[1]) {
    const username = match[1].replace('@', '');
    const foundId = findUserIdByUsername(username);
    if (foundId) {
      bannedUsers.delete(foundId);
      await bot.sendMessage(ADMIN_ID, `✅ @${username} unbanned.`);
    } else {
      await bot.sendMessage(ADMIN_ID, `❌ Username @${username} not found in cache.`);
    }
  }
});

// ===== cache username -> userId =====
const usernameCache = new Map(); // username -> userId

function findUserIdByUsername(username) {
  return usernameCache.get(username.toLowerCase()) || null;
}

// ===== پیام‌های عادی کاربران =====
bot.on('message', async (msg) => {
  const userId = msg.from.id;
  const text = msg.text || '';

  // نادیده گرفتن دستورات و دکمه‌ها
  if (text.startsWith('/') || text === '🙈 Hide Username') return;

  // ذخیره username در cache
  if (msg.from.username) {
    usernameCache.set(msg.from.username.toLowerCase(), userId);
  }

  // اگه ادمین داره پیام میده
  if (isAdmin(userId)) {
    // اگه reply به پیام کاربر
    if (msg.reply_to_message) {
      const targetUserId = messageMap.get(msg.reply_to_message.message_id);
      if (targetUserId) {
        await relayToUser(msg, targetUserId);
      }
    }
    // پیام‌های ادمین به بات فقط ارسال میشه، تاییدیه نمیاد
    return;
  }

  // بررسی بن
  if (isBanned(userId)) {
    await bot.sendMessage(userId, '🚫 You are banned from using this bot.');
    return;
  }

  // بررسی اسپم
  const sig = getMessageSignature(msg);
  const spammed = checkSpam(userId, sig);
  if (spammed) {
    await bot.sendMessage(userId, '🚫 You have been banned due to repeated messages.');
    return;
  }

  // relay به ادمین
  await relayToAdmin(msg, userId);

  // تاییدیه برای کاربر
  await bot.sendMessage(userId, 'The tide has delivered your message 🌊');
});

console.log('🤖 Bot is running...');
