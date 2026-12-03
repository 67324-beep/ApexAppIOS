import type { RingSnapshot } from '../ble/RingConnection';
import { T } from './theme';

/** One short, reassuring sentence about the ring — never a technical message. */
export function ringStatus(s: RingSnapshot): { text: string; color: string } {
  switch (s.link) {
    case 'starting':
      return { text: 'Démarrage…', color: T.text.muted };
    case 'bluetooth-off':
      return { text: 'Bluetooth désactivé', color: T.recovery.yellow };
    case 'no-permission':
      return { text: 'Autorisation nécessaire', color: T.recovery.yellow };
    case 'not-paired':
      return { text: 'Aucune bague', color: T.text.muted };
    case 'connecting':
      return { text: 'Connexion…', color: T.effort };
    case 'searching':
      return { text: s.charging ? 'En charge' : 'Hors de portée', color: T.text.muted };
    case 'connected':
      if (s.syncing) return { text: 'Mise à jour…', color: T.effort };
      if (s.charging) return { text: 'En charge', color: T.recovery.green };
      return { text: 'Connectée', color: T.recovery.green };
  }
}

export type Alert = { tone: 'info' | 'warning' | 'danger'; title: string; text?: string; goToRing?: boolean };

/** The single most useful thing to tell the user right now, if any. */
export function ringAlert(s: RingSnapshot): Alert | null {
  if (s.link === 'bluetooth-off') {
    return {
      tone: 'warning',
      title: 'Le Bluetooth est désactivé',
      text: 'Activez-le dans le Centre de contrôle pour que la bague envoie vos données.',
    };
  }
  if (s.link === 'no-permission') {
    return {
      tone: 'warning',
      title: 'L’app n’a pas accès au Bluetooth',
      text: 'Ouvrez Réglages › APEX et autorisez le Bluetooth.',
    };
  }
  if (s.link === 'not-paired') {
    return { tone: 'info', title: 'Associez votre bague', text: 'C’est rapide : environ 30 secondes.', goToRing: true };
  }
  if (s.battery !== null && s.battery <= 15 && !s.charging) {
    return {
      tone: s.battery <= 8 ? 'danger' : 'warning',
      title: `Batterie de la bague faible (${s.battery} %)`,
      text: 'Rechargez-la avant ce soir pour ne pas perdre le suivi de votre nuit.',
    };
  }
  if (s.notice) return { tone: 'info', title: s.notice };
  if (s.link === 'searching' && s.lastSyncAt && Date.now() - s.lastSyncAt > 24 * 3600_000) {
    return {
      tone: 'info',
      title: 'Bague introuvable depuis un moment',
      text: 'Portez-la près du téléphone : la reconnexion se fait toute seule.',
      goToRing: true,
    };
  }
  return null;
}
