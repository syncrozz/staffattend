import { randomUUID } from 'node:crypto';
import { isValidReportSlug } from './reportSlug.js';

const OPERATION_CHUNK_SIZE = 400;

function makeError(HttpsErrorCtor, code, message) {
  if (typeof HttpsErrorCtor === 'function' && HttpsErrorCtor !== Error) return new HttpsErrorCtor(code, message);
  const error = new Error(message);
  error.code = code;
  return error;
}

export function assertSessionOperationAvailable(eventData, HttpsErrorCtor = Error) {
  if (eventData?.maintenanceOperation) {
    throw makeError(HttpsErrorCtor, 'failed-precondition', 'Sesi sedang menjalani operasi. Sila cuba semula selepas operasi selesai.');
  }
}

async function finishSessionNameOperation({
  db,
  eventRef,
  institutionId,
  eventId,
  operation,
  actor,
  actorUid,
  assertCanManageEvent,
  serverTimestamp,
  deleteField,
  HttpsErrorCtor
}) {
  await visitCollectionInChunks({
    db,
    eventRef,
    institutionId,
    eventId,
    collectionName: 'attendanceRecords',
    operation,
    HttpsErrorCtor,
    onPage: async (transaction, documents, snapshots) => {
      documents.forEach((document, index) => {
        if (snapshots[index].exists) transaction.update(document.ref, { eventName: operation.targetName });
      });
    }
  });

  await db.runTransaction(async (transaction) => {
    const eventSnapshot = await transaction.get(eventRef);
    if (!eventSnapshot.exists) throw makeError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui.');
    const eventData = eventSnapshot.data();
    assertCanManageEvent(actor, actorUid, eventData);
    assertOperationIsActive(eventData, operation, HttpsErrorCtor);
    transaction.update(eventRef, {
      maintenanceOperation: deleteField(),
      updatedAt: serverTimestamp()
    });
  });
}

function assertOperationIsActive(eventData, operation, HttpsErrorCtor) {
  if (!eventData || eventData.status === 'ARCHIVED') {
    throw makeError(HttpsErrorCtor, 'failed-precondition', 'Sesi arkib adalah baca sahaja.');
  }
  const active = eventData.maintenanceOperation;
  if (!active || active.operationId !== operation.operationId || active.type !== operation.type) {
    throw makeError(HttpsErrorCtor, 'aborted', 'Operasi sesi telah berubah. Sila cuba semula.');
  }
}

async function visitCollectionInChunks({
  db,
  eventRef,
  institutionId,
  eventId,
  collectionName,
  operation,
  HttpsErrorCtor,
  onPage
}) {
  const collection = db.collection(`institutions/${institutionId}/${collectionName}`);
  let cursor = null;
  while (true) {
    let query = collection.where('eventId', '==', eventId).limit(OPERATION_CHUNK_SIZE);
    if (cursor) query = query.startAfter(cursor);
    const snapshot = await query.get();
    if (snapshot.docs.length === 0) break;

    await db.runTransaction(async (transaction) => {
      const eventSnapshot = await transaction.get(eventRef);
      if (!eventSnapshot.exists) {
        throw makeError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui semasa operasi.');
      }
      assertOperationIsActive(eventSnapshot.data(), operation, HttpsErrorCtor);
      const docs = await Promise.all(snapshot.docs.map((document) => transaction.get(document.ref)));
      await onPage(transaction, snapshot.docs, docs);
    });

    cursor = snapshot.docs[snapshot.docs.length - 1];
    if (snapshot.docs.length < OPERATION_CHUNK_SIZE) break;
  }
}

export async function executeUpdateSessionNameOperation({
  db,
  institutionId,
  eventId,
  name,
  actor,
  actorUid,
  assertCanManageEvent,
  writeAudit,
  serverTimestamp,
  deleteField,
  HttpsErrorCtor = Error
}) {
  const eventRef = db.doc(`institutions/${institutionId}/events/${eventId}`);
  const requestedOperationId = randomUUID();
  const operation = await db.runTransaction(async (transaction) => {
    const eventSnapshot = await transaction.get(eventRef);
    if (!eventSnapshot.exists) throw makeError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui.');
    const eventData = eventSnapshot.data();
    assertCanManageEvent(actor, actorUid, eventData);
    if (eventData.status === 'ARCHIVED') {
      throw makeError(HttpsErrorCtor, 'failed-precondition', 'Sesi arkib adalah baca sahaja.');
    }

    const pending = eventData.maintenanceOperation;
    if (pending) {
      if (pending.type !== 'RENAME' || pending.targetName !== name || !pending.operationId) {
        throw makeError(HttpsErrorCtor, 'failed-precondition', 'Operasi sesi lain sedang berjalan; sila lengkapkan atau cuba semula operasi tersebut dahulu.');
      }
      return pending;
    }

    const nextOperation = {
      type: 'RENAME',
      operationId: requestedOperationId,
      targetName: name,
      startedAt: serverTimestamp()
    };
    transaction.update(eventRef, {
      name,
      maintenanceOperation: nextOperation,
      updatedAt: serverTimestamp()
    });
    writeAudit(transaction, eventRef, actorUid, 'SESSION_RENAMED');
    return nextOperation;
  });

  await finishSessionNameOperation({
    db,
    eventRef,
    institutionId,
    eventId,
    operation,
    actor,
    actorUid,
    assertCanManageEvent,
    serverTimestamp,
    deleteField,
    HttpsErrorCtor
  });

  return { eventId, name };
}

export async function executeResumeSessionNameOperation({
  db,
  institutionId,
  eventId,
  actor,
  actorUid,
  assertCanManageEvent,
  serverTimestamp,
  deleteField,
  HttpsErrorCtor = Error
}) {
  const eventRef = db.doc(`institutions/${institutionId}/events/${eventId}`);
  const pendingOperation = await db.runTransaction(async (transaction) => {
    const eventSnapshot = await transaction.get(eventRef);
    if (!eventSnapshot.exists) throw makeError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui.');
    const eventData = eventSnapshot.data();
    assertCanManageEvent(actor, actorUid, eventData);
    if (eventData.status === 'ARCHIVED') {
      throw makeError(HttpsErrorCtor, 'failed-precondition', 'Sesi arkib adalah baca sahaja.');
    }
    const pending = eventData.maintenanceOperation;
    if (!pending) return null;
    if (
      pending.type !== 'RENAME' || !pending.operationId ||
      typeof pending.targetName !== 'string' || !pending.targetName.trim() || pending.targetName.length > 200
    ) {
      throw makeError(HttpsErrorCtor, 'failed-precondition', 'Operasi sesi aktif bukan rename yang boleh disambung semula.');
    }
    return pending;
  });

  if (!pendingOperation) {
    const eventSnapshot = await eventRef.get();
    if (!eventSnapshot.exists) throw makeError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui.');
    const eventData = eventSnapshot.data();
    assertCanManageEvent(actor, actorUid, eventData);
    if (eventData.maintenanceOperation || eventData.status === 'ARCHIVED') {
      throw makeError(HttpsErrorCtor, 'aborted', 'Keadaan sesi telah berubah. Sila cuba semula.');
    }
    return { eventId, name: eventData.name, resumed: false };
  }

  try {
    await finishSessionNameOperation({
      db,
      eventRef,
      institutionId,
      eventId,
      operation: pendingOperation,
      actor,
      actorUid,
      assertCanManageEvent,
      serverTimestamp,
      deleteField,
      HttpsErrorCtor
    });
  } catch (error) {
    const currentSnapshot = await eventRef.get();
    if (!currentSnapshot.exists) throw error;
    const currentEvent = currentSnapshot.data();
    assertCanManageEvent(actor, actorUid, currentEvent);
    if (!currentEvent.maintenanceOperation && currentEvent.name === pendingOperation.targetName) {
      return { eventId, name: pendingOperation.targetName, resumed: true };
    }
    throw error;
  }

  return { eventId, name: pendingOperation.targetName, resumed: true };
}

function isActivationLockActive(snapshot, now, ttlMs) {
  const startedAt = snapshot?.exists ? snapshot.data()?.startedAt : null;
  return Boolean(startedAt && typeof startedAt.toMillis === 'function' && now() - startedAt.toMillis() < ttlMs);
}

export async function executeDeleteSessionOperation({
  db,
  institutionId,
  eventId,
  actor,
  actorUid,
  assertCanManageEvent,
  activationLockRef,
  activationLockTtlMs,
  now = Date.now,
  serverTimestamp,
  HttpsErrorCtor = Error
}) {
  const eventRef = db.doc(`institutions/${institutionId}/events/${eventId}`);
  const requestedOperationId = randomUUID();
  const operation = await db.runTransaction(async (transaction) => {
    const [eventSnapshot, activationLock] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(activationLockRef)
    ]);
    if (!eventSnapshot.exists) throw makeError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui.');
    const eventData = eventSnapshot.data();
    assertCanManageEvent(actor, actorUid, eventData);
    if (eventData.status === 'ARCHIVED') {
      throw makeError(HttpsErrorCtor, 'failed-precondition', 'Sesi arkib tidak boleh dipadam.');
    }

    const pending = eventData.maintenanceOperation;
    if (pending) {
      if (pending.type === 'DELETE' && pending.operationId) return pending;
      throw makeError(HttpsErrorCtor, 'failed-precondition', 'Operasi sesi lain sedang berjalan; sila lengkapkan atau cuba semula operasi tersebut dahulu.');
    }
    if (isActivationLockActive(activationLock, now, activationLockTtlMs)) {
      throw makeError(HttpsErrorCtor, 'failed-precondition', 'Sesi sedang diaktifkan. Sila cuba padam semula sebentar lagi.');
    }

    const reportSlug = isValidReportSlug(eventData.reportSlug) ? eventData.reportSlug.trim() : null;
    let slugRef = null;
    let slugSnapshot = null;
    if (reportSlug) {
      slugRef = db.doc(`publicReportSlugs/${reportSlug}`);
      slugSnapshot = await transaction.get(slugRef);
    }
    const nextOperation = {
      type: 'DELETE',
      operationId: requestedOperationId,
      reportSlug,
      startedAt: serverTimestamp()
    };
    transaction.update(eventRef, {
      status: 'CLOSED',
      closedAt: serverTimestamp(),
      closedByUid: actorUid,
      maintenanceOperation: nextOperation,
      updatedAt: serverTimestamp()
    });
    const slugData = slugSnapshot?.exists ? slugSnapshot.data() || {} : null;
    if (slugRef && slugData?.institutionId === institutionId && slugData?.eventId === eventId) {
      transaction.delete(slugRef);
    }
    return nextOperation;
  });

  for (const collectionName of ['attendanceRecords', 'attendanceRemarks']) {
    await visitCollectionInChunks({
      db,
      eventRef,
      institutionId,
      eventId,
      collectionName,
      operation,
      HttpsErrorCtor,
      onPage: async (transaction, documents, snapshots) => {
        documents.forEach((document, index) => {
          if (snapshots[index].exists) transaction.delete(document.ref);
        });
      }
    });
  }

  await db.runTransaction(async (transaction) => {
    const eventSnapshot = await transaction.get(eventRef);
    if (!eventSnapshot.exists) throw makeError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui semasa operasi.');
    assertOperationIsActive(eventSnapshot.data(), operation, HttpsErrorCtor);
  });
  await db.recursiveDelete(eventRef);
  return { eventId, deleted: true };
}
