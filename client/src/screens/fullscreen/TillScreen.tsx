import type { MenuView } from '../../contracts';
import { FullScreen } from '../../components/FullScreen';
import { Banner } from '../../components/ui';
import { useResource } from '../../lib/useResource';
import { OpenOrders, TakeOrder } from '../restaurant/RestaurantScreen';
import s from './FullScreens.module.css';

/** The restaurant till on its own device: the menu and the order on one side, open orders beside it. */
export default function TillScreen() {
  const menu = useResource<MenuView>('/api/restaurant/menu', { cacheKey: 'menu' });
  return (
    <FullScreen title="Restaurant till" back="/restaurant">
      {menu.error && !menu.data ? <Banner tone="error">{menu.error}</Banner> : null}
      <div className={s.till}>
        <section aria-label="New order" className={s.pane}>
          <TakeOrder menu={menu.data} onSent={() => undefined} />
        </section>
        <section aria-label="Open orders" className={s.pane}>
          <h2 className={s.paneTitle}>Open orders</h2>
          <OpenOrders />
        </section>
      </div>
    </FullScreen>
  );
}
