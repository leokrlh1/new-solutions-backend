import type { FastifyReply, FastifyRequest } from 'fastify';

import { verifyAccessToken } from '../utils/jwt';

function extractToken(request: FastifyRequest) {
  const authHeader = request.headers.authorization;

  if (!authHeader) {
    return null;
  }

  const [scheme, token] = authHeader.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return null;
  }

  return token;
}

export async function authenticate(request: FastifyRequest, reply: FastifyReply) {
  try {
    const token = extractToken(request);

    if (!token) {
      return reply.status(401).send({
        message: 'Token ausente.'
      });
    }

    const payload = verifyAccessToken(token);
    request.auth = payload;
  } catch {
    return reply.status(401).send({
      message: 'Token inválido.'
    });
  }
}

export async function ensureAdmin(request: FastifyRequest, reply: FastifyReply) {
  await authenticate(request, reply);

  if (reply.sent) return;

  if (request.auth?.type !== 'admin') {
    return reply.status(403).send({
      message: 'Acesso permitido apenas para administradores.'
    });
  }
}

export async function ensureEmployee(request: FastifyRequest, reply: FastifyReply) {
  await authenticate(request, reply);

  if (reply.sent) return;

  if (request.auth?.type !== 'employee') {
    return reply.status(403).send({
      message: 'Acesso permitido apenas para funcionários.'
    });
  }
}
