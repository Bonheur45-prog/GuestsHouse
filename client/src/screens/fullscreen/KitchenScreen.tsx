import { FullScreen } from '../../components/FullScreen';
import { Kitchen } from '../restaurant/RestaurantScreen';

/** The kitchen display: tickets in big type, new ones every few seconds, late ones marked. */
export default function KitchenScreen() {
  return (
    <FullScreen title="Kitchen" back="/restaurant">
      <Kitchen display />
    </FullScreen>
  );
}
