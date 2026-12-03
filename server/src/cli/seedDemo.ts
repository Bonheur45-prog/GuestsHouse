import { addDays, newId, zonedNow } from '../contracts';
import { eq } from 'drizzle-orm';
import { loadActor } from '../access/accessService';
import { register } from '../auth/authService';
import { closeDatabase, inCompany, t } from '../data';
import { openShift, recordExpense } from '../services/moneyService';
import { addPerson, listRoles } from '../services/peopleService';
import {
  createBuilding,
  createRooms,
  createRoomType,
  createWing,
  listProperties,
  updateProperty,
} from '../services/propertyService';
import { createItem, createOrder, saveCategory } from '../services/restaurantService';
import { addItem, addSupplier, receive, useStock } from '../services/stockService';
import { createStay, payStay } from '../services/stayService';

/**
 * npm run seed:demo — a demo guesthouse to try the app with (never on a real company's
 * database). Log in as demo@guestshouse.test / demo-password-1, or as
 * reception@guestshouse.test / demo-password-1 for the receptionist's view.
 */
const email = process.env.DEMO_EMAIL ?? 'demo@guestshouse.test';
const password = 'demo-password-1';

const issued = await register(
  {
    companyName: 'Lakeside Stays Ltd',
    propertyName: 'Lakeside Guesthouse, Rubavu',
    ownerName: 'Aline Uwase',
    email,
    password,
    phone: '+250 788 100 200',
  },
  'seed',
);
const companyId = issued.view.company!.id;
const userId = issued.view.user.id;

await inCompany(companyId, async (tx) => {
  let actor = await loadActor(tx, userId, companyId);
  const [prop] = await listProperties(tx, actor);
  await updateProperty(tx, actor, prop!.id, { address: 'Avenue de la Plage, Gisenyi', phone: '+250 788 100 200' });
  const main = prop!.buildings[0]!;
  await tx.update(t.buildings).set({ name: 'Main house' }).where(eq(t.buildings.id, main.id));
  const withAnnex = await createBuilding(tx, actor, { propertyId: prop!.id, name: 'Garden annex' });
  const annex = withAnnex.buildings.find((b) => b.name === 'Garden annex')!;
  const withWing = await createWing(tx, actor, { buildingId: annex.id, name: 'Lake wing' });
  const wing = withWing.wings[0]!;
  await createRoomType(tx, actor, {
    propertyId: prop!.id,
    name: 'Single',
    nightlyRate: 25000,
    maxGuests: 1,
    amenities: ['wifi', 'shared_bathroom', 'hot_water', 'fan', 'mosquito_net'],
  });
  await createRoomType(tx, actor, {
    propertyId: prop!.id,
    name: 'Double',
    nightlyRate: 35000,
    maxGuests: 2,
    amenities: ['wifi', 'private_bathroom', 'hot_water', 'tv', 'fan', 'desk', 'wardrobe'],
  });
  const types = await createRoomType(tx, actor, {
    propertyId: prop!.id,
    name: 'Family',
    nightlyRate: 55000,
    maxGuests: 4,
    amenities: ['wifi', 'private_bathroom', 'hot_water', 'tv', 'balcony', 'lake_view', 'kettle', 'wardrobe'],
  });
  const single = types.roomTypes.find((r) => r.name === 'Single')!;
  const double = types.roomTypes.find((r) => r.name === 'Double')!;
  const family = types.roomTypes.find((r) => r.name === 'Family')!;
  await createRooms(tx, actor, { buildingId: main.id, roomTypeId: double.id, from: 101, to: 104, floor: 1 });
  await createRooms(tx, actor, { buildingId: main.id, roomTypeId: single.id, from: 201, to: 203, floor: 2 });
  await createRooms(tx, actor, {
    buildingId: annex.id,
    wingId: wing.id,
    roomTypeId: double.id,
    from: 301,
    to: 303,
    floor: 0,
  });
  const all = await createRooms(tx, actor, {
    buildingId: annex.id,
    wingId: wing.id,
    roomTypeId: family.id,
    number: '304',
    floor: 0,
  });

  const roles = await listRoles(tx, actor);
  const role = (key: string) => roles.find((r) => r.key === key)!.id;
  await addPerson(tx, actor, {
    name: 'Eric Habimana',
    email: 'reception@guestshouse.test',
    password,
    roles: [{ roleId: role('receptionist'), propertyId: null }],
  });
  await addPerson(tx, actor, {
    name: 'Diane Mukamana',
    email: 'housekeeping@guestshouse.test',
    password,
    roles: [{ roleId: role('housekeeper'), propertyId: null }],
  });
  await addPerson(tx, actor, {
    name: 'Patrick Niyonzima',
    email: 'kitchen@guestshouse.test',
    password,
    roles: [{ roleId: role('kitchen'), propertyId: null }],
  });
  // Demo staff skip the first-login password change, so the demo can be shown quickly.
  await tx.update(t.users).set({ mustChangePassword: false }).where(eq(t.users.companyId, companyId));

  const menu = await saveCategory(tx, actor, { name: 'Breakfast' });
  await saveCategory(tx, actor, { name: 'Mains' });
  const cats = await saveCategory(tx, actor, { name: 'Drinks' });
  const cat = (name: string) => cats.categories.find((c) => c.name === name)!.id;
  void menu;
  await createItem(tx, actor, {
    categoryId: cat('Breakfast'),
    name: 'Spanish omelette',
    price: 3500,
    station: 'kitchen',
    kind: 'food',
    available: true,
  });
  await createItem(tx, actor, {
    categoryId: cat('Mains'),
    name: 'Grilled tilapia with chips',
    price: 9000,
    station: 'kitchen',
    kind: 'food',
    available: true,
  });
  await createItem(tx, actor, {
    categoryId: cat('Mains'),
    name: 'Goat brochettes',
    price: 6000,
    station: 'kitchen',
    kind: 'food',
    available: true,
  });
  await createItem(tx, actor, {
    categoryId: cat('Drinks'),
    name: 'Primus',
    price: 1500,
    station: 'bar',
    kind: 'drink',
    available: true,
  });
  const items = await createItem(tx, actor, {
    categoryId: cat('Drinks'),
    name: 'African tea',
    price: 1000,
    station: 'bar',
    kind: 'drink',
    available: true,
  });

  actor = await loadActor(tx, userId, companyId);
  const today = zonedNow(actor.company.timezone).day;
  await openShift(tx, actor, { id: newId(), propertyId: prop!.id, openingFloat: 20000 });
  const room = (n: string) => all.rooms.find((r) => r.number === n)!.id;
  const guests = [
    { n: '101', name: 'Jean-Paul Mugabo', nights: 2, pay: 35000 },
    { n: '102', name: 'Grace Ingabire', nights: 3, pay: 0 },
    { n: '301', name: 'Thomas Keller', nights: 1, pay: 35000 },
    { n: '304', name: 'The Habimana family', nights: 4, pay: 100000 },
  ];
  let firstStay = '';
  for (const g of guests) {
    const stay = await createStay(tx, actor, {
      id: newId(),
      roomId: room(g.n),
      guest: {
        fullName: g.name,
        phone: '+250 78' + Math.floor(1000000 + Math.random() * 8999999),
        idType: 'national_id',
        idNumber: `1199${Math.floor(Math.random() * 1e12)}`,
      },
      arrival: today,
      departure: addDays(today, g.nights),
      adults: 2,
      children: g.n === '304' ? 2 : 0,
      source: 'walk_in',
      checkInNow: true,
    });
    firstStay ||= stay.id;
    if (g.pay)
      await payStay(tx, actor, {
        id: newId(),
        stayId: stay.id,
        method: g.pay > 50000 ? 'mtn_momo' : 'cash',
        amount: g.pay,
      });
  }
  await createStay(tx, actor, {
    id: newId(),
    roomId: room('103'),
    guest: { fullName: 'Sandrine Uwimana', phone: '+250 788 555 010' },
    arrival: today,
    departure: addDays(today, 2),
    adults: 1,
    children: 0,
    source: 'whatsapp',
    checkInNow: false,
  });
  await createStay(tx, actor, {
    id: newId(),
    roomId: room('302'),
    guest: { fullName: 'Kofi Mensah', phone: '+233 24 000 1111' },
    arrival: addDays(today, 2),
    departure: addDays(today, 5),
    adults: 2,
    children: 0,
    source: 'online',
    checkInNow: false,
  });
  await tx
    .update(t.rooms)
    .set({ status: 'dirty' })
    .where(eq(t.rooms.id, room('202')));
  await tx
    .update(t.rooms)
    .set({ status: 'out_of_order', notes: 'Water heater being replaced' })
    .where(eq(t.rooms.id, room('203')));
  const tilapia = items.items.find((i) => i.name === 'Grilled tilapia with chips')!;
  const tea = items.items.find((i) => i.name === 'African tea')!;
  await createOrder(tx, actor, {
    id: newId(),
    propertyId: prop!.id,
    service: 'room',
    stayId: firstStay,
    lines: [
      { id: newId(), menuItemId: tilapia.id, quantity: 1 },
      { id: newId(), menuItemId: tea.id, quantity: 2 },
    ],
    sendToKitchen: true,
  });
  await recordExpense(tx, actor, {
    id: newId(),
    propertyId: prop!.id,
    category: 'food_supplies',
    description: 'Vegetables from the market',
    amount: 12000,
    method: 'cash',
  });

  // Kitchen and bar stock: three items, two suppliers, one delivery, some used.
  // Primus runs low and the rice is out, so "Likely to run out soon" has something to show.
  const stockItem = async (name: string, unit: string, category: 'food' | 'drink', lowLevel: number) => {
    const v = await addItem(tx, actor, { propertyId: prop!.id, name, unit, category, lowLevel });
    return v.items.find((i) => i.name === name)!.id;
  };
  const beer = await stockItem('Primus beer', 'bottle', 'drink', 24);
  await stockItem('Rice', 'kg', 'food', 5);
  const oil = await stockItem('Cooking oil', 'litre', 'food', 3);
  await addSupplier(tx, actor, prop!.id, { name: 'Bralirwa depot', phone: '+250 788 300 400' });
  const market = await addSupplier(tx, actor, prop!.id, { name: 'Kimironko market' });
  const depot = market.suppliers.find((x) => x.name === 'Bralirwa depot')!.id;
  await receive(tx, actor, {
    id: newId(),
    propertyId: prop!.id,
    supplierId: depot,
    reference: 'DN-1042',
    lines: [{ itemId: beer, quantity: 48, cost: 43200 }],
  });
  await receive(tx, actor, {
    id: newId(),
    propertyId: prop!.id,
    supplierId: market.suppliers.find((x) => x.name === 'Kimironko market')!.id,
    lines: [{ itemId: oil, quantity: 25, cost: 37500 }],
  });
  await useStock(tx, actor, { id: newId(), itemId: beer, kind: 'use', quantity: 30, note: 'Bar' });
});

console.log(`Demo ready. Log in as ${email} / ${password}`);
await closeDatabase();
