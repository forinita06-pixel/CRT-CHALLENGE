(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const NICKNAME_REGEX = /^[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ ._-]+$/;
  const SUSPICIOUS_REGEX = /(<|>|script|javascript:|onerror|onload|onclick|eval\(|document\.|window\.)/i;

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function validateNicknameClient(raw) {
    if (typeof raw !== 'string') {
      return { ok: false, error: 'Introduce un apodo válido.' };
    }
    const cleaned = raw.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 2) {
      return { ok: false, error: 'El apodo debe tener al menos 2 caracteres.' };
    }
    if (cleaned.length > 16) {
      return { ok: false, error: 'El apodo no puede superar los 16 caracteres.' };
    }
    if (SUSPICIOUS_REGEX.test(raw) || !NICKNAME_REGEX.test(cleaned)) {
      return { ok: false, error: 'Usa solo letras, números, espacios, guiones o puntos.' };
    }
    return { ok: true, value: cleaned };
  }

  function validateRoomCodeClient(raw) {
    if (typeof raw !== 'string') {
      return { ok: false, error: 'Introduce el código de la sala.' };
    }
    const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '');
    if (cleaned.length !== 6) {
      return { ok: false, error: 'El código de sala debe tener exactamente 6 caracteres.' };
    }
    for (let i = 0; i < cleaned.length; i++) {
      if (!ROOM_CODE_ALPHABET.includes(cleaned[i])) {
        return { ok: false, error: 'El código contiene caracteres no válidos.' };
      }
    }
    return { ok: true, value: cleaned };
  }

  CRT.Validation = {
    escapeHtml,
    validateNicknameClient,
    validateRoomCodeClient
  };
})(typeof window !== 'undefined' ? window : globalThis);
