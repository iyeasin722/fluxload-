import { db, isDbConfigured } from './index.ts';
import { users, downloadHistory } from './schema.ts';
import { eq, desc } from 'drizzle-orm';

// In-memory fallback store when Cloud SQL / Postgres is not provisioned
const memoryUsers = new Map<string, {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  photoUrl: string | null;
  createdAt: Date;
}>();
const memoryHistory: Array<{
  id: number;
  userUid: string | null;
  url: string;
  title: string;
  thumbnail: string | null;
  fileSize: string | null;
  format: string | null;
  quality: string | null;
  telegramPostUrl: string | null;
  createdAt: Date;
}> = [];
let nextId = 1;

export async function getOrCreateUser(uid: string, email: string, displayName?: string, photoUrl?: string) {
  if (!isDbConfigured) {
    const existing = memoryUsers.get(uid);
    const record = {
      id: existing?.id ?? nextId++,
      uid,
      email,
      displayName: displayName || null,
      photoUrl: photoUrl || null,
      createdAt: existing?.createdAt ?? new Date(),
    };
    memoryUsers.set(uid, record);
    return record;
  }

  try {
    const result = await db.insert(users)
      .values({
        uid,
        email,
        displayName: displayName || null,
        photoUrl: photoUrl || null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName || null,
          photoUrl: photoUrl || null,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.warn("Database user upsert failed, using in-memory fallback:", error);
    const existing = memoryUsers.get(uid);
    const record = {
      id: existing?.id ?? nextId++,
      uid,
      email,
      displayName: displayName || null,
      photoUrl: photoUrl || null,
      createdAt: existing?.createdAt ?? new Date(),
    };
    memoryUsers.set(uid, record);
    return record;
  }
}

export async function saveDownloadToHistory(data: {
  userUid?: string;
  url: string;
  title: string;
  thumbnail?: string;
  fileSize?: string;
  format?: string;
  quality?: string;
  telegramPostUrl?: string;
}) {
  if (!isDbConfigured) {
    const record = {
      id: nextId++,
      userUid: data.userUid || null,
      url: data.url,
      title: data.title,
      thumbnail: data.thumbnail || null,
      fileSize: data.fileSize || null,
      format: data.format || null,
      quality: data.quality || null,
      telegramPostUrl: data.telegramPostUrl || null,
      createdAt: new Date(),
    };
    memoryHistory.unshift(record);
    return record;
  }

  try {
    const res = await db.insert(downloadHistory)
      .values({
        userUid: data.userUid || null,
        url: data.url,
        title: data.title,
        thumbnail: data.thumbnail || null,
        fileSize: data.fileSize || null,
        format: data.format || null,
        quality: data.quality || null,
        telegramPostUrl: data.telegramPostUrl || null,
      })
      .returning();
    return res[0];
  } catch (error) {
    console.warn("Failed to save download history in database, using in-memory fallback:", error);
    const record = {
      id: nextId++,
      userUid: data.userUid || null,
      url: data.url,
      title: data.title,
      thumbnail: data.thumbnail || null,
      fileSize: data.fileSize || null,
      format: data.format || null,
      quality: data.quality || null,
      telegramPostUrl: data.telegramPostUrl || null,
      createdAt: new Date(),
    };
    memoryHistory.unshift(record);
    return record;
  }
}

export async function getUserDownloadHistory(userUid: string) {
  if (!isDbConfigured) {
    return memoryHistory.filter((item) => item.userUid === userUid);
  }

  try {
    return await db.select()
      .from(downloadHistory)
      .where(eq(downloadHistory.userUid, userUid))
      .orderBy(desc(downloadHistory.createdAt));
  } catch (error) {
    console.warn("Failed to fetch download history from database, returning in-memory items:", error);
    return memoryHistory.filter((item) => item.userUid === userUid);
  }
}

