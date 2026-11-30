const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function validateRevokeMemberPayload(rawData, HttpsErrorCtor) {
  const payload = rawData && typeof rawData === 'object' ? rawData : {};
  const institutionId = typeof payload.institutionId === 'string' ? payload.institutionId.trim() : '';
  const targetUid = typeof payload.uid === 'string' ? payload.uid.trim() : '';

  if (!VALID_ID_PATTERN.test(institutionId)) {
    throw new HttpsErrorCtor('invalid-argument', 'Konteks institusi tidak sah.');
  }
  if (!VALID_ID_PATTERN.test(targetUid)) {
    throw new HttpsErrorCtor('invalid-argument', 'UID ahli institusi tidak sah.');
  }

  return { institutionId, targetUid };
}

export async function executeRevokeInstitutionMemberTransaction({
  db,
  institutionId,
  targetUid,
  actorUid,
  isPlatformOwner,
  serverTimestamp,
  HttpsErrorCtor
}) {
  if (targetUid === actorUid && !isPlatformOwner) {
    throw new HttpsErrorCtor(
      'permission-denied',
      'Anda tidak dibenarkan membatalkan keahlian anda sendiri.'
    );
  }

  const institutionRef = db.doc(`institutions/${institutionId}`);
  const memberRef = db.doc(`institutions/${institutionId}/members/${targetUid}`);
  const userMembershipRef = db.doc(`users/${targetUid}/memberships/${institutionId}`);

  let revokedRole = null;

  await db.runTransaction(async (transaction) => {
    const [instSnap, memberSnap, userMembershipSnap] = await Promise.all([
      transaction.get(institutionRef),
      transaction.get(memberRef),
      transaction.get(userMembershipRef)
    ]);

    if (!instSnap.exists) {
      throw new HttpsErrorCtor('not-found', 'Institusi tidak ditemui.');
    }
    if (!isPlatformOwner && instSnap.data()?.status !== 'ACTIVE') {
      throw new HttpsErrorCtor('failed-precondition', 'Institusi tidak aktif atau sedang digantung.');
    }
    if (!memberSnap.exists) {
      throw new HttpsErrorCtor('not-found', 'Rekod keahlian institusi tidak ditemui.');
    }

    const memberData = memberSnap.data() || {};
    if (memberData.role === 'INSTITUTION_ADMIN' && !isPlatformOwner) {
      throw new HttpsErrorCtor(
        'permission-denied',
        'Hanya Platform Owner boleh membatalkan keahlian Institution Admin.'
      );
    }

    revokedRole = memberData.role || null;
    const now = serverTimestamp();

    transaction.update(memberRef, {
      status: 'REVOKED',
      assignedByUid: actorUid,
      updatedAt: now
    });

    if (userMembershipSnap.exists) {
      transaction.update(userMembershipRef, {
        status: 'REVOKED',
        updatedAt: now
      });
    }
  });

  return {
    status: 'REVOKED',
    institutionId,
    uid: targetUid,
    role: revokedRole
  };
}
