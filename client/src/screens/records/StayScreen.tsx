import type { PropertyView } from '../../contracts';
import { useNavigate, useParams } from 'react-router-dom';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { StayPanel } from '../frontdesk/StayPanel';

/** A stay on its own page (/stays/:id): the same bill and actions as the side panel, with room to read. */
export default function StayScreen() {
  const { id = '' } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const properties = useResource<PropertyView[]>('/api/properties', { cacheKey: 'properties' });
  const property = properties.data?.find((p) => p.id === me.propertyId) ?? null;
  return (
    <StayPanel
      key={id}
      stayId={id}
      property={property}
      page={{
        crumbs: [
          { label: 'Front desk', to: '/frontdesk' },
          { label: 'Reservations', to: '/reservations' },
        ],
      }}
      onClose={() => navigate('/reservations')}
      onChanged={() => undefined}
    />
  );
}
