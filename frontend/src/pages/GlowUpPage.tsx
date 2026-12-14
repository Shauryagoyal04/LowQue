import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, type AvatarParts, type ShopItem, type Slot } from '../api';
import { Avatar } from '../components/Avatar';
import { BackLink, ErrorBox, Loading, Sheet } from '../components/Bits';
import { SignIn } from '../components/SignIn';
import { useLoad } from '../hooks';
import { formatCoins } from '../lib';

export const SLOTS: { slot: Slot; label: string }[] = [
  { slot: 'bg', label: 'Background' },
  { slot: 'face', label: 'Face' },
  { slot: 'hat', label: 'Hat' },
  { slot: 'eyes', label: 'Eyes' },
];

const NAME_RE = /^[A-Za-z0-9_]{3,20}$/;

export function nameErrorText(code: string): string {
  switch (code) {
    case 'invalid_name':
      return '3 to 20 letters, digits or underscores. No spaces.';
    case 'name_blocked':
      return "Let's keep it friendly. Try another.";
    case 'name_taken':
      return 'Someone got there first. Try another.';
    case 'rate_limited':
      return 'Easy there. Try again in a minute.';
    default:
      return "Couldn't save that name. Try again?";
  }
}

export function shopErrorText(code: string): string {
  switch (code) {
    case 'not_enough_coins':
      return 'Not enough coins. Go be lonely and win some.';
    case 'sign_in_required':
      return 'Sign in with Google to spend coins.';
    case 'not_owned':
      return "You don't own that one yet.";
    case 'already_owned':
      return 'Already yours.';
    case 'unknown_item':
      return 'That item wandered off.';
    case 'invalid_avatar':
      return "That combo doesn't exist.";
    case 'rate_limited':
      return 'Easy there. Try again in a minute.';
    default:
      return 'Shop hiccup. Try again?';
  }
}

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');

const VALUE_LABELS: Record<string, string> = { none: 'none', dot: 'dots', pale: 'pale' };

export function GlowUpPage() {
  const shop = useLoad(() => api.shop(), []);
  const me = useLoad(() => api.me(), []);
  const [avatar, setAvatar] = useState<AvatarParts | null>(null);
  const [tab, setTab] = useState<Slot>('bg');
  const [confirm, setConfirm] = useState<ShopItem | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [signIn, setSignIn] = useState(false);

  useEffect(() => {
    if (shop.data && !avatar) setAvatar(shop.data.avatar);
  }, [shop.data, avatar]);

  /** Refetch player + shop and take the server's avatar (after sign in/out). */
  async function resync() {
    await me.reload();
    try {
      const fresh = await api.shop();
      shop.setData(fresh);
      setAvatar(fresh.avatar);
    } catch {
      await shop.reload();
    }
  }

  const isGuest = me.data ? me.data.isGuest : !!shop.data?.coinsPending;

  async function equip(item: ShopItem) {
    if (!avatar) return;
    const next = { ...avatar, [item.slot]: item.value } as AvatarParts;
    setBusy(true);
    try {
      await api.setAvatar(next);
      setAvatar(next);
      setNotice(null);
    } catch (e) {
      setNotice({ kind: 'err', text: shopErrorText(codeOf(e)) });
    } finally {
      setBusy(false);
    }
  }

  async function buy(item: ShopItem) {
    setConfirm(null);
    setBusy(true);
    try {
      await api.buy(item.id);
    } catch (e) {
      const code = codeOf(e);
      if (code !== 'already_owned') {
        setNotice({ kind: 'err', text: shopErrorText(code) });
        setBusy(false);
        return;
      }
    }
    await shop.reload();
    setBusy(false);
    await equip(item);
    setNotice({ kind: 'ok', text: 'Yours now. Looking expensive.' });
  }

  function tap(item: ShopItem) {
    if (!avatar || busy) return;
    if (avatar[item.slot] === item.value) return;
    if (item.price === 0 || item.owned) {
      void equip(item);
      return;
    }
    if (isGuest) {
      setNotice({ kind: 'err', text: 'Sign in with Google to spend coins.' });
      return;
    }
    setNotice(null);
    setConfirm(item);
  }

  async function signOut() {
    try {
      await api.logout();
    } finally {
      await resync();
    }
  }

  async function afterSignIn() {
    setSignIn(false);
    await resync();
  }

  if (!shop.data || !avatar) {
    return (
      <div className="screen screen--lime">
        <main className="column">
          <header className="topbar">
            <BackLink />
          </header>
          {shop.error ? <ErrorBox message={shop.error.message} onRetry={() => void shop.reload()} /> : <Loading label="opening the wardrobe" />}
        </main>
      </div>
    );
  }

  const s = shop.data;
  const items = s.items.filter((i) => i.slot === tab);

  return (
    <div className="screen screen--lime">
      {isGuest && (
        <div className="guest-strip" role="note">
          <p>Coins are pending. Sign in with Google to spend them.</p>
          <button type="button" className="btn btn--white btn--small" onClick={() => setSignIn(true)}>
            sign in
          </button>
        </div>
      )}
      <main className="column glow">
        <header className="topbar">
          <BackLink />
          <h1 className="page-title page-title--inline">
            Glow <span className="pill pill--yellow">up</span>
          </h1>
          <span className="coins" aria-label={`${s.coins} coins${s.coinsPending ? ', pending' : ''}`}>
            <CoinIcon />
            {formatCoins(s.coins)}
            {s.coinsPending && <span className="coins__pending">pending</span>}
          </span>
        </header>

        <div className="glow__preview">
          <Avatar {...avatar} size={168} label="your avatar preview" />
        </div>

        <NameForm current={me.data?.displayName ?? ''} onSaved={(name) => me.data && me.setData({ ...me.data, displayName: name })} />

        <div className="tabs" role="tablist" aria-label="avatar parts">
          {SLOTS.map((t) => (
            <button
              key={t.slot}
              type="button"
              role="tab"
              id={`tab-${t.slot}`}
              aria-selected={tab === t.slot}
              aria-controls="tiles"
              className={`tab${tab === t.slot ? ' is-on' : ''}`}
              onClick={() => setTab(t.slot)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="tiles" id="tiles" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {items.map((item) => {
            const on = avatar[item.slot] === item.value;
            const tag = on ? 'on' : item.price === 0 ? 'free' : item.owned ? 'owned' : formatCoins(item.price);
            const preview = { ...avatar, [item.slot]: item.value } as AvatarParts;
            const name = VALUE_LABELS[item.value] ?? item.value;
            return (
              <button
                key={item.id}
                type="button"
                className={`tile${on ? ' is-on' : ''}${!on && item.price > 0 && !item.owned ? ' is-locked' : ''}`}
                aria-pressed={on}
                aria-label={`${name}, ${on ? 'wearing' : tag === 'free' || tag === 'owned' ? tag : `${item.price} coins`}`}
                onClick={() => tap(item)}
                disabled={busy}
              >
                <Avatar {...preview} size={60} />
                <span className="tile__name">{name}</span>
                <span className={`tile__tag tile__tag--${on ? 'on' : tag === 'free' || tag === 'owned' ? tag : 'price'}`}>
                  {tag !== 'on' && tag !== 'free' && tag !== 'owned' && <CoinIcon small />}
                  {tag}
                </span>
              </button>
            );
          })}
        </div>

        <p className={`notice${notice?.kind === 'err' ? ' notice--err' : ''}`} role="status" aria-live="polite">
          {notice?.text ?? ''}
        </p>

        {me.data && !me.data.isGuest && (
          <button type="button" className="link-btn link-btn--ink" onClick={() => void signOut()}>
            sign out
          </button>
        )}
      </main>

      {confirm && (
        <Sheet title={`Buy for ${formatCoins(confirm.price)}?`} onClose={() => setConfirm(null)}>
          <div className="confirm">
            <Avatar {...avatar} {...{ [confirm.slot]: confirm.value }} size={96} />
            <p className="muted">
              {VALUE_LABELS[confirm.value] ?? confirm.value}. you have {formatCoins(s.coins)} coins.
            </p>
            <div className="btn-row">
              <button type="button" className="btn btn--soft" onClick={() => setConfirm(null)}>
                nah
              </button>
              <button type="button" className="btn btn--pink" onClick={() => void buy(confirm)}>
                yes, buy
              </button>
            </div>
          </div>
        </Sheet>
      )}
      {signIn && (
        <Sheet title="sign in to spend" onClose={() => setSignIn(false)}>
          <SignIn onSignedIn={() => void afterSignIn()} />
        </Sheet>
      )}
    </div>
  );
}

function NameForm({ current, onSaved }: { current: string; onSaved: (name: string) => void }) {
  const [name, setName] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(current), [current]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = name.trim();
    setSaved(false);
    if (!NAME_RE.test(v)) return setError(nameErrorText('invalid_name'));
    if (v === current) return setError(null);
    setBusy(true);
    setError(null);
    try {
      const me = await api.updateName(v);
      onSaved(me?.displayName ?? v);
      setSaved(true);
    } catch (err) {
      setError(nameErrorText(codeOf(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="name-form" onSubmit={submit}>
      <label htmlFor="display-name" className="name-form__label">
        name
      </label>
      <div className="name-form__row">
        <input
          id="display-name"
          type="text"
          value={name}
          maxLength={20}
          autoComplete="nickname"
          spellCheck={false}
          aria-invalid={!!error}
          aria-describedby="name-msg"
          onChange={(e) => {
            setName(e.target.value);
            setSaved(false);
          }}
        />
        <button type="submit" className="btn btn--yellow btn--small" disabled={busy}>
          save
        </button>
      </div>
      <p id="name-msg" className={error ? 'form-error' : 'muted small'} role={error ? 'alert' : undefined}>
        {error ?? (saved ? 'saved. fresh.' : ' ')}
      </p>
    </form>
  );
}

function CoinIcon({ small }: { small?: boolean }) {
  const s = small ? 12 : 18;
  return (
    <svg viewBox="0 0 20 20" width={s} height={s} aria-hidden="true" className="coin-icon">
      <circle cx="10" cy="10" r="8.5" fill="#FFE14A" stroke="#0F3D2E" strokeWidth="2" />
      <path d="M8 6v8h5" fill="none" stroke="#0F3D2E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
