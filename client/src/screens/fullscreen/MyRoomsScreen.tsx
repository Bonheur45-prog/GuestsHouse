import type { HousekeepingView } from '../../contracts';
import { FullScreen } from '../../components/FullScreen';
import { Skeleton } from '../../components/Page';
import { Banner } from '../../components/ui';
import { query } from '../../lib/api';
import { ago } from '../../lib/format';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { Rooms } from '../housekeeping/HousekeepingScreen';
import s from './MyRooms.module.css';

/**
 * A housekeeper's phone: the rooms given to them today, what to do next in each, and how far
 * they are. Works offline like the rest of housekeeping; changes wait on the phone.
 */
export default function MyRoomsScreen() {
  const me = useMe();
  const list = useResource<HousekeepingView>(
    me.propertyId ? `/api/housekeeping${query({ propertyId: me.propertyId })}` : null,
    { cacheKey: `hk2:${me.propertyId}` },
  );
  const v = list.data;
  const mine = v?.rooms.filter((r) => r.assigneeId === me.view.user.id) ?? [];
  const scope = mine.length ? mine : (v?.rooms ?? []);
  const done = scope.filter((r) => r.status === 'clean' || r.status === 'inspected').length;
  return (
    <FullScreen title={mine.length ? 'My rooms' : 'Rooms to clean'} back="/housekeeping">
      <div className={s.wrap}>
        {list.staleSince ? (
          <Banner tone="warn">No connection: rooms as they were {ago(list.staleSince)}.</Banner>
        ) : null}
        {list.error && !v ? <Banner tone="error">{list.error}</Banner> : null}
        {!v && !list.error ? <Skeleton lines={6} height={64} /> : null}
        {v && scope.length ? (
          <div className={s.progress}>
            <span>
              <strong>{done}</strong> of {scope.length} room{scope.length === 1 ? '' : 's'} ready
            </span>
            <span className={s.track} aria-hidden>
              <span className={s.fill} style={{ width: `${Math.round((done / scope.length) * 100)}%` }} />
            </span>
          </div>
        ) : null}
        {v ? <Rooms v={v} onChange={list.setData} reload={() => void list.reload()} focus /> : null}
      </div>
    </FullScreen>
  );
}
