import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 10;

export async function hashSecret(value: string) {
  return bcrypt.hash(value, SALT_ROUNDS);
}

export async function compareSecret(value: string, hash: string) {
  return bcrypt.compare(value, hash);
}
