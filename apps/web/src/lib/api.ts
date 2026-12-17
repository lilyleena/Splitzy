"use client";
import type { UserDto } from "@splitzy/shared";
import { webApp } from "./telegram";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

type MockIdentity = { telegramId: number; firstName: string };
const MOCK_KEY = "splitzy.mock";
let token: string | null = null;

export const getToken = () => token;
export function mockIdentity(): MockIdentity | null {
  const raw = sessionStorage.getItem(MOCK_KEY);
  return raw ? (JSON.parse(raw) as MockIdentity) : null;
}
export function setMockIdentity(id: MockIdentity | null) {
  if (id) sessionStorage.setItem(MOCK_KEY, JSON.stringify(id));
  else sessionStorage.removeItem(MOCK_KEY);
}

async function parse(res: Response) {
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "NETWORK", body?.error?.message ?? "Could not reach Splitzy. Try again.");
  return body;
}

let inflight: Promise<UserDto | null> | null = null;
/** Signs in with Telegram initData, or the stored development identity. Null = no way to sign in yet. */
export function signIn(): Promise<UserDto | null> {
  inflight ??= (async () => {
    const tg = webApp();
    const mock = mockIdentity();
    if (!tg && !mock) return null;
    const res = await fetch(`/api/v1/auth/${tg ? "telegram" : "mock"}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(tg ? { initData: tg.initData } : mock),
    });
    const { data } = await parse(res);
    token = data.token;
    return data.user as UserDto;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function raw(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const res = await fetch(`/api/v1${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  if (res.status === 401 && !retried && (await signIn())) return raw(path, init, true);
  return res;
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await raw(path, body === undefined ? { method } : { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  return (await parse(res)).data as T;
}

export async function apiPage<T>(path: string): Promise<{ data: T[]; nextCursor: string | null }> {
  const body = await parse(await raw(path));
  return { data: body.data, nextCursor: body.meta.nextCursor };
}

export async function uploadImage(path: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  await parse(await raw(path, { method: "PUT", body: form }));
}

export async function fetchImage(path: string): Promise<Blob> {
  const res = await raw(path);
  if (!res.ok) await parse(res);
  return res.blob();
}
