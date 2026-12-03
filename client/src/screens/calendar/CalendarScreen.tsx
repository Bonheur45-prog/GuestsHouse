import type { PropertyView } from '../../contracts';
import { CalendarPlus } from '@phosphor-icons/react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Page, PageHeader } from '../../components/Page';
import { Button } from '../../components/ui';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { CalendarView } from '../frontdesk/CalendarView';
import { StayPanel } from '../frontdesk/StayPanel';

/**
 * THE CALENDAR, on its own page with the whole width: rooms down the side, days across.
 * Drag a stay to move it, drag its end to change the leaving day, tap an empty night to book.
 */
export default function CalendarScreen() {
  const me = useMe();
  const navigate = useNavigate();
  const properties = useResource<PropertyView[]>('/api/properties', { cacheKey: 'properties' });
  const property = properties.data?.find((p) => p.id === me.propertyId) ?? null;
  const [stayId, setStayId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  return (
    <Page wide>
      <PageHeader
        crumbs={[{ label: 'Front desk', to: '/frontdesk' }]}
        title="Calendar"
        meta={me.property?.name}
        actions={
          me.can('frontdesk:reserve') ? (
            <Button
              variant="primary"
              icon={<CalendarPlus size={20} />}
              onClick={() => navigate('/frontdesk?new=booking')}
            >
              New reservation
            </Button>
          ) : null
        }
      />
      <CalendarView
        version={version}
        onOpenStay={setStayId}
        onBook={(roomId, arrival) =>
          me.can('frontdesk:reserve')
            ? navigate(`/frontdesk?new=booking&roomId=${roomId}&arrival=${arrival}`)
            : undefined
        }
      />
      {stayId ? (
        <StayPanel
          stayId={stayId}
          property={property}
          onClose={() => setStayId(null)}
          onChanged={() => setVersion((v) => v + 1)}
        />
      ) : null}
    </Page>
  );
}
