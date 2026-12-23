import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, isWinnerBanner, type Banner, type Me } from '../api';
import { Avatar } from './Avatar';

export const BANNER_MESSAGE_MAX = 60;

export function bannerErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    switch (e.code) {
      case 'message_blocked':
        return "That one's not banner-friendly. Keep it clean.";
      case 'message_invalid':
        return 'No links, emails or phone numbers. 60 chars max.';
      case 'sign_in_required':
        return 'Sign in with Google to say something.';
      case 'not_banner_holder':
        return 'Your banner time is up.';
      case 'rate_limited':
        return 'Easy there. Try again in a minute.';
    }
  }
  return "Couldn't post that. Try again?";
}

export function isBannerHolder(banner: Banner | null, me: Me, lastRoundId: string | null): boolean {
  return (
    isWinnerBanner(banner) &&
    !banner.hidden &&
    banner.player.displayName === me.displayName &&
    lastRoundId !== null &&
    banner.roundId === lastRoundId
  );
}

interface Props {
  banner: Banner | null;
  me?: Me;
  lastRoundId?: string | null;
  onUpdated?: () => void;
}

export function BannerStrip({ banner, me, lastRoundId = null, onUpdated }: Props) {
  if (!banner) {
    return (
      <div className="banner banner--empty">
        <p>no winner yet. could be you.</p>
      </div>
    );
  }
  if (!isWinnerBanner(banner)) {
    return (
      <div className="banner banner--empty">
        <p>nobody won last night. too many twins.</p>
      </div>
    );
  }
  if (banner.hidden) {
    return (
      <div className="banner banner--empty">
        <p>last night's winner is keeping it low-key.</p>
      </div>
    );
  }
  const holder = !!me && isBannerHolder(banner, me, lastRoundId);
  return (
    <div className="banner" aria-label="last night's winner">
      <Avatar {...banner.player.avatar} size={52} />
      <div className="banner__text">
        <p className="banner__line">
          <strong>{banner.player.displayName}</strong> won with{' '}
          <span className="pill pill--yellow banner__num">{banner.winningNumber}</span>
        </p>
        {banner.message && <p className="banner__quote">"{banner.message}"</p>}
        {holder && me?.isGuest && (
          <Link className="banner__say" to="/glow-up">
            sign in to claim your coins and say something
          </Link>
        )}
        {holder && !me?.isGuest && <BannerMessageForm current={banner.message} onUpdated={onUpdated} />}
      </div>
    </div>
  );
}

function BannerMessageForm({ current, onUpdated }: { current: string | null; onUpdated?: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(current ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const msg = text.trim();
    if (!msg) return setError('Say something first.');
    if (msg.length > BANNER_MESSAGE_MAX) return setError('60 chars max.');
    setBusy(true);
    setError(null);
    try {
      await api.bannerMessage(msg);
      setSaved(true);
      setOpen(false);
      onUpdated?.();
    } catch (err) {
      setError(bannerErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="banner__say" onClick={() => setOpen(true)}>
        {saved ? 'posted. change it?' : current ? 'change your line' : 'say something (60 chars)'}
      </button>
    );
  }
  return (
    <form className="banner__form" onSubmit={submit}>
      <label className="sr-only" htmlFor="banner-msg">
        say something (60 chars)
      </label>
      <input
        id="banner-msg"
        type="text"
        value={text}
        maxLength={BANNER_MESSAGE_MAX}
        placeholder="say something (60 chars)"
        onChange={(e) => setText(e.target.value)}
        autoFocus
      />
      <span className="banner__count" aria-hidden="true">
        {BANNER_MESSAGE_MAX - text.length}
      </span>
      <button type="submit" className="btn btn--yellow btn--small" disabled={busy}>
        post
      </button>
      {error && (
        <p className="form-error form-error--dark" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
