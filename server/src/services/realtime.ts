import type { Server } from 'socket.io';

let io: Server | null = null;
export function setIo(server: Server) { io = server; }
export function emitToUser(userId: number, event: string, payload: unknown) { io?.to(`user:${userId}`).emit(event, payload); }
export function emitToRole(role: string, event: string, payload: unknown) { io?.to(`role:${role}`).emit(event, payload); }
export function emitToRoom(room: string, event: string, payload: unknown) { io?.to(room).emit(event, payload); }
