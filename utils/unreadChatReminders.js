import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import Notification from "../models/Notification.js";
import User from "../models/authModal.js";
import "../models/Subscription.js";
import { cleanupExpiredSlots, isSubscribed } from "./chatSlots.js";
import { notifyUser } from "./pushNotifyUser.js";

export const REMINDER_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 15 * 60 * 1000;
// Unread chats older than this with no reminder history predate the feature.
const BACKLOG_AGE_MS = 2 * REMINDER_INTERVAL_MS;

const reminderKey = (userId) => `unreadReminders.${userId}`;

/** Stop reminders for a reader once they have opened the chat. */
export async function clearUnreadReminder(conversationId, userId) {
  await Promise.all([
    Conversation.updateOne(
      { _id: conversationId, [reminderKey(userId)]: { $exists: true } },
      { $unset: { [reminderKey(userId)]: "" } },
      { timestamps: false }
    ),
    Notification.deleteMany({
      user: userId,
      type: "chat",
      "data.conversationId": String(conversationId),
      "data.reminder": true,
    }),
  ]);
}

async function expireFreeUserChats(now) {
  const users = await User.find({ "chatSlots.expiresAt": { $lte: now } }).populate(
    "subscription"
  );
  for (const user of users) {
    if (!isSubscribed(user)) {
      await cleanupExpiredSlots(user);
    }
  }
}

function reminderBody(count, language) {
  if (language === "hi") {
    return count === 1
      ? "आपका 1 संदेश अभी तक पढ़ा नहीं गया है"
      : `आपके ${count} संदेश अभी तक पढ़े नहीं गए हैं`;
  }
  return count === 1
    ? "You have 1 unread message"
    : `You have ${count} unread messages`;
}

const hasBlocked = (user, otherId) =>
  (user.blockedUsers || []).some((id) => String(id) === String(otherId));

export async function sendUnreadChatReminders(now = new Date()) {
  await expireFreeUserChats(now);

  const cutoff = new Date(now.getTime() - REMINDER_INTERVAL_MS);
  const groups = await Message.aggregate([
    { $match: { isRead: false } },
    {
      $group: {
        _id: { conversationId: "$conversationId", receiver: "$receiver" },
        count: { $sum: 1 },
        oldestAt: { $min: "$createdAt" },
        latestId: { $max: "$_id" },
        sender: { $first: "$sender" },
      },
    },
    { $match: { oldestAt: { $lte: cutoff } } },
  ]);

  let sent = 0;
  for (const group of groups) {
    const { conversationId, receiver } = group._id;
    const key = reminderKey(receiver);

    const conversation = await Conversation.findById(conversationId)
      .select({ participants: 1, unreadReminders: 1 })
      .lean();
    if (!conversation) continue;

    const participants = (conversation.participants || []).map(String);
    if (!participants.includes(String(receiver))) continue;

    const lastSentAt = conversation.unreadReminders?.[String(receiver)];
    if (lastSentAt && new Date(lastSentAt) > cutoff) continue;

    const [reader, sender] = await Promise.all([
      User.findById(receiver).select("language isBlocked blockedUsers").lean(),
      User.findById(group.sender).select("name isBlocked blockedUsers").lean(),
    ]);
    if (!reader || !sender || reader.isBlocked || sender.isBlocked) continue;
    if (hasBlocked(reader, group.sender) || hasBlocked(sender, receiver)) continue;

    // Claim this reminder atomically so parallel servers cannot send it twice.
    const claim = await Conversation.updateOne(
      {
        _id: conversationId,
        $or: [{ [key]: { $exists: false } }, { [key]: { $lte: cutoff } }],
      },
      { $set: { [key]: now } },
      { timestamps: false }
    );
    if (!claim.modifiedCount) continue;

    if (!lastSentAt && now - new Date(group.oldestAt) > BACKLOG_AGE_MS) continue;

    const stillUnread = await Message.exists({ _id: group.latestId, isRead: false });
    if (!stillUnread) {
      await clearUnreadReminder(conversationId, receiver);
      continue;
    }

    await Notification.deleteMany({
      user: receiver,
      type: "chat",
      "data.conversationId": String(conversationId),
      "data.reminder": true,
    });

    await notifyUser({
      userId: receiver,
      title: sender.name || "New message",
      body: reminderBody(group.count, reader.language),
      type: "chat",
      channelId: "chat",
      data: {
        type: "chat",
        conversationId: String(conversationId),
        senderId: String(group.sender),
        messageId: String(group.latestId),
        reminder: true,
      },
    });
    sent += 1;

    if (!(await Message.exists({ _id: group.latestId, isRead: false }))) {
      await clearUnreadReminder(conversationId, receiver);
    }
  }

  return sent;
}

export function startUnreadChatReminders() {
  const flag = process.env.UNREAD_CHAT_REMINDERS;
  // Local dev shares the live database, so only the deployed server sends reminders.
  const enabled = flag ? flag === "true" : process.env.npm_lifecycle_event !== "dev";
  if (!enabled) {
    console.log("Unread chat reminders disabled");
    return;
  }

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const sent = await sendUnreadChatReminders();
      if (sent) console.log(`Sent ${sent} unread chat reminder(s)`);
    } catch (error) {
      console.error("Unread chat reminder job failed:", error);
    } finally {
      running = false;
    }
  };

  void tick();
  setInterval(tick, CHECK_INTERVAL_MS).unref();
}
