import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { prisma } from "../db";
import { verifyToken } from "../services/auth";
import type { Config } from "../config";

let io: Server | null = null;

export function attachRealtime(server: HttpServer, config: Config) {
  io = new Server(server, { path: "/api/socket.io", addTrailingSlash: false, serveClient: false });
  io.use(async (socket, next) => {
    try {
      socket.data.userId = await verifyToken(config, String(socket.handshake.auth.token ?? ""));
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });
  io.on("connection", (socket) => void socket.join(`user:${socket.data.userId}`));
  return io;
}

/**
 * Tell a group's current members that something changed. The event carries only the id;
 * clients refetch over REST. Recipients are resolved per event, so removed members stop hearing.
 */
export function groupChanged(groupId: string, alsoUserIds: string[] = []) {
  if (!io) return;
  void prisma.groupMember
    .findMany({ where: { groupId, leftAt: null }, select: { userId: true } })
    .then((members) => {
      const rooms = [...members.map((m) => m.userId), ...alsoUserIds].map((id) => `user:${id}`);
      if (rooms.length) io?.to(rooms).emit("group:changed", { groupId });
    })
    .catch(() => {});
}
