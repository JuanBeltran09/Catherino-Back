-- CreateTable
CREATE TABLE "AdminUser" (
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL DEFAULT 'Administrador Catherino',
    "email" TEXT,
    "phone" TEXT,
    "passwordHash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "mfaTotpSecretEncrypted" TEXT,
    "mfaRecoveryHashes" TEXT,
    "mfaConfirmedAt" TIMESTAMP(3),
    "mfaFailedAttempts" INTEGER NOT NULL DEFAULT 0,
    "mfaLockedUntil" TIMESTAMP(3),
    "sessionVersion" INTEGER NOT NULL DEFAULT 1,
    "adminInviteCodeHash" TEXT,
    "adminInviteExpiresAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminRefreshSession" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminRefreshSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminUser_email_key" ON "AdminUser"("email");

-- CreateIndex
CREATE UNIQUE INDEX "AdminUser_phone_key" ON "AdminUser"("phone");

-- CreateIndex
CREATE INDEX "AdminUser_isActive_idx" ON "AdminUser"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "AdminRefreshSession_tokenHash_key" ON "AdminRefreshSession"("tokenHash");

-- CreateIndex
CREATE INDEX "AdminRefreshSession_adminUserId_revokedAt_idx" ON "AdminRefreshSession"("adminUserId", "revokedAt");

-- CreateIndex
CREATE INDEX "AdminRefreshSession_expiresAt_idx" ON "AdminRefreshSession"("expiresAt");

-- AddForeignKey
ALTER TABLE "AdminRefreshSession" ADD CONSTRAINT "AdminRefreshSession_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;
