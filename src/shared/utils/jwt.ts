import jwt from 'jsonwebtoken';

import { env } from '../lib/env';

export type AccessTokenPayload = {
  sub: string;
  companyId: string;
  type: 'admin' | 'employee';
  role?: string;
};

const TOKEN_EXPIRES_IN = '12h';

export function signAccessToken(payload: AccessTokenPayload) {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: TOKEN_EXPIRES_IN
  });
}

export function verifyAccessToken(token: string) {
  return jwt.verify(token, env.JWT_SECRET) as AccessTokenPayload;
}
