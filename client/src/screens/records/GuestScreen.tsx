import { useNavigate, useParams } from 'react-router-dom';
import { GuestPanel } from '../frontdesk/GuestsView';

/** A guest's profile on its own page (/guests/:id): details, pictures, standing and every stay. */
export default function GuestScreen() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  return (
    <GuestPanel
      key={id}
      guestId={id}
      page={{
        crumbs: [
          { label: 'Front desk', to: '/frontdesk' },
          { label: 'Guests', to: '/frontdesk?view=guests' },
        ],
      }}
      onClose={() => navigate('/frontdesk?view=guests')}
      onOpenStay={(stayId) => navigate(`/stays/${stayId}`)}
    />
  );
}
