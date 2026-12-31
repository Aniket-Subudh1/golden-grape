import { AUDIT_ACTIONS, type AuditAction } from '@/lib/audit';
import { APIError, type CollectionConfig, type FieldAccess } from 'payload';
import { effectiveRoles, type Grants, hasRole, hiddenUnless, isStaff, none, ROLES } from '@/lib/access';
import { addButton, boolCell, l, type Label, listOnly } from '@/lib/admin';
import { LOCALE_NAMES, LOCALES } from '@/lib/i18n';

const adminOnly: FieldAccess = ({ req }) => hasRole(req.user, ['admin']);

// What each role may do, in everyday words (the values stay the role codes of lib/access.ts).
export const ROLE_LABELS: Record<(typeof ROLES)[number], ReturnType<typeof l>> = {
  admin: l('Propriétaire : tout, l’équipe et les accès', 'Owner: everything, the team and access', 'Inhaber: alles, Team und Zugänge', 'Proprietário: tudo, a equipa e os acessos'),
  manager: l('Gérant : site, réglages, chiffres', 'Manager: website, settings, figures', 'Leitung: Website, Einstellungen, Zahlen', 'Gerente: site, definições, números'),
  sales: l('Ventes : commandes, clients, devis, factures', 'Sales: orders, customers, quotations, invoices', 'Verkauf: Bestellungen, Kunden, Angebote, Rechnungen', 'Vendas: encomendas, clientes, orçamentos, faturas'),
  stock: l('Stock : produits, inventaires, réceptions', 'Stock: products, counts, deliveries', 'Lager: Produkte, Inventuren, Wareneingänge', 'Stock: produtos, inventários, receções'),
  attendance: l('Pointage : arrivée et départ', 'Time clock: check in and out', 'Zeiterfassung: Kommen und Gehen', 'Ponto: entrada e saída'),
};

const users: CollectionConfig = {
  slug: 'users',
  labels: { singular: l('Membre de l’équipe', 'Team member', 'Teammitglied', 'Membro da equipa'), plural: l('Équipe', 'Team', 'Team', 'Equipa') },
  // Staff stay signed in for 30 days, like shop accounts (Payload's default is 2 hours). Signing out ends the session.
  auth: { tokenExpiration: 60 * 60 * 24 * 30 },
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'email', 'roles', 'active'],
    hidden: hiddenUnless('manager'),
    description: l(
      'Les personnes qui peuvent se connecter ici, et ce que chacune peut faire.',
      'The people who can sign in here, and what each one may do.',
      'Die Personen, die sich hier anmelden können, und was jede darf.',
      'As pessoas que podem entrar aqui e o que cada uma pode fazer.',
    ),
    components: {
      ...addButton('users', l('Ajouter une personne', 'Add a person', 'Person hinzufügen', 'Adicionar uma pessoa')),
      edit: { SaveButton: '@/components/admin/save-button' },
    },
  },
  access: {
    // Every staff member reads and edits their own profile; admin/manager read everyone; only admin manages accounts.
    read: ({ req: { user } }) => (hasRole(user, ['manager']) ? true : user?.collection === 'users' ? { id: { equals: user.id } } : false),
    create: isStaff('admin'),
    update: ({ req: { user } }) => (hasRole(user, ['admin']) ? true : user?.collection === 'users' ? { id: { equals: user.id } } : false),
    delete: isStaff('admin'),
    unlock: isStaff('admin'),
  },
  hooks: {
    beforeLogin: [
      ({ user }) => {
        if (user.active === false) throw new APIError('This account is disabled.', 401, null, true);
        return user;
      },
    ],
    beforeChange: [
      ({ data, originalDoc, req, operation }) => {
        const removesOwnAdmin =
          operation === 'update' &&
          req.user?.id === originalDoc?.id &&
          originalDoc?.roles?.includes('admin') &&
          Array.isArray(data.roles) &&
          !data.roles.includes('admin');
        if (removesOwnAdmin) throw new APIError('You cannot remove your own admin role.', 400, null, true);
        return data;
      },
      // What every access check reads (lib/access.ts): the roles plus the areas Team & access gives them. Worked out
      // on each save, so a role taken away never leaves its areas behind.
      async ({ data, originalDoc, req }) => {
        const settings = await req.payload.findGlobal({ slug: 'BusinessSettings', depth: 0, overrideAccess: true, req });
        data.effectiveRoles = effectiveRoles((data.roles ?? originalDoc?.roles) as string[], settings.access?.grants as Grants);
        return data;
      },
    ],
  },
  fields: [
    { name: 'name', type: 'text', required: true, label: l('Nom', 'Name', 'Name', 'Nome') },
    {
      name: 'roles',
      type: 'select',
      hasMany: true,
      required: true,
      saveToJWT: true,
      label: l('Peut gérer', 'May manage', 'Darf verwalten', 'Pode gerir'),
      options: ROLES.map((value) => ({ value, label: ROLE_LABELS[value] })),
      access: { create: adminOnly, update: adminOnly },
    },
    {
      // Written only by the hook above and by Team & access; in the token, for the staff app.
      name: 'effectiveRoles',
      type: 'select',
      hasMany: true,
      saveToJWT: true,
      options: [...ROLES],
      access: { create: () => false, update: () => false },
      admin: { hidden: true },
    },
    {
      type: 'row',
      fields: [
        {
          name: 'active',
          type: 'checkbox',
          defaultValue: true,
          label: l('Peut se connecter', 'May sign in', 'Darf sich anmelden', 'Pode entrar'),
          access: { create: adminOnly, update: adminOnly },
          admin: { width: '50%', components: boolCell() },
        },
        {
          name: 'locale',
          type: 'select',
          options: LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] })),
          defaultValue: 'fr',
          required: true,
          label: l('Langue des e-mails', 'Language of e-mails', 'Sprache der E-Mails', 'Língua dos e-mails'),
          admin: { width: '50%', isClearable: false },
        },
      ],
    },
  ],
};

// GG-046: the activity log, written only by lib/audit.ts. Managers can read it (who changed what, and why).
export const AUDIT_LABELS: Record<AuditAction, Label> = {
  'order.status': l('Commande : statut', 'Order: status', 'Bestellung: Status', 'Encomenda: estado'),
  'order.bankAccount': l('Commande : compte bancaire du virement', 'Order: bank account for the transfer', 'Bestellung: Bankkonto der Überweisung', 'Encomenda: conta bancária da transferência'),
  'order.payment': l('Commande : paiement reçu', 'Order: payment received', 'Bestellung: Zahlung erhalten', 'Encomenda: pagamento recebido'),
  'order.refundRequest': l('Commande : remboursement demandé', 'Order: refund requested', 'Bestellung: Erstattung angefordert', 'Encomenda: reembolso pedido'),
  'order.refund': l('Commande : remboursement envoyé', 'Order: refund sent', 'Bestellung: Erstattung gesendet', 'Encomenda: reembolso enviado'),
  'order.return': l('Commande : articles rapportés', 'Order: items returned', 'Bestellung: Artikel zurück', 'Encomenda: artigos devolvidos'),
  'reservation.status': l('Réservation : statut', 'Reservation: status', 'Reservierung: Status', 'Reserva: estado'),
  'booking.status': l('Réservation d’événement : statut', 'Event booking: status', 'Veranstaltungsbuchung: Status', 'Reserva de evento: estado'),
  'booking.payment': l('Réservation d’événement : paiement reçu', 'Event booking: payment received', 'Veranstaltungsbuchung: Zahlung erhalten', 'Reserva de evento: pagamento recebido'),
  'booking.refund': l('Réservation d’événement : remboursement', 'Event booking: refund', 'Veranstaltungsbuchung: Erstattung', 'Reserva de evento: reembolso'),
  'stock.adjust': l('Stock : correction', 'Stock: adjustment', 'Bestand: Korrektur', 'Stock: correção'),
  'stock.count': l('Stock : inventaire validé', 'Stock: count posted', 'Bestand: Inventur gebucht', 'Stock: inventário validado'),
  'purchase.receive': l('Achats : marchandise reçue', 'Purchasing: goods received', 'Einkauf: Ware erhalten', 'Compras: mercadoria recebida'),
  'catalogue.import': l('Catalogue : import de fichier', 'Catalogue: file import', 'Katalog: Dateiimport', 'Catálogo: importação de ficheiro'),
  'catalogue.photo': l('Catalogue : photo importée', 'Catalogue: photo imported', 'Katalog: Foto importiert', 'Catálogo: foto importada'),
  'quotation.created': l('Devis : préparé', 'Quotation: prepared', 'Angebot: erstellt', 'Orçamento: preparado'),
  'quotation.sent': l('Devis : envoyé au client', 'Quotation: sent to the customer', 'Angebot: an den Kunden gesendet', 'Orçamento: enviado ao cliente'),
  'quotation.viewed': l('Devis : consulté par le client', 'Quotation: viewed by the customer', 'Angebot: vom Kunden angesehen', 'Orçamento: visto pelo cliente'),
  'quotation.accepted': l('Devis : accepté et signé', 'Quotation: accepted and signed', 'Angebot: angenommen und unterschrieben', 'Orçamento: aceite e assinado'),
  'quotation.declined': l('Devis : refusé', 'Quotation: declined', 'Angebot: abgelehnt', 'Orçamento: recusado'),
  'quotation.expired': l('Devis : expiré', 'Quotation: expired', 'Angebot: abgelaufen', 'Orçamento: expirado'),
  'quotation.order': l('Devis : commande créée', 'Quotation: order created', 'Angebot: Bestellung erstellt', 'Orçamento: encomenda criada'),
  'invoice.issued': l('Facture : émise', 'Invoice: issued', 'Rechnung: ausgestellt', 'Fatura: emitida'),
  'invoice.paid': l('Facture : payée', 'Invoice: paid', 'Rechnung: bezahlt', 'Fatura: paga'),
  'creditNote.issued': l('Avoir : émis', 'Credit note: issued', 'Gutschrift: ausgestellt', 'Nota de crédito: emitida'),
  'deliveryNote.issued': l('Bon de livraison : émis', 'Delivery note: issued', 'Lieferschein: ausgestellt', 'Guia de remessa: emitida'),
  'attendance.corrected': l('Pointage : corrigé', 'Time clock: corrected', 'Zeiterfassung: korrigiert', 'Ponto: corrigido'),
  'pos.import': l('Caisse : ventes importées', 'Till: sales imported', 'Kasse: Verkäufe importiert', 'Caixa: vendas importadas'),
  'doc.create': l('Ajout', 'Created', 'Erstellt', 'Criado'),
  'doc.update': l('Modification', 'Changed', 'Geändert', 'Alterado'),
  'doc.delete': l('Suppression', 'Deleted', 'Gelöscht', 'Eliminado'),
};

const auditLogs: CollectionConfig = {
  slug: 'auditLogs',
  labels: { singular: l('Action', 'Action', 'Aktion', 'Ação'), plural: l('Historique', 'Activity history', 'Verlauf', 'Histórico') },
  admin: {
    useAsTitle: 'ref',
    defaultColumns: ['createdAt', 'user', 'action', 'ref', 'reason', 'targetCollection'],
    listSearchableFields: ['ref', 'reason'],
    hidden: hiddenUnless('manager'),
    description: l(
      'Qui a fait quoi, quand et pourquoi : paiements, remboursements, statuts, annulations, stock et modifications faites ici. Lecture seule.',
      'Who did what, when and why: payments, refunds, statuses, cancellations, stock and changes made here. Read only.',
      'Wer was wann und warum getan hat: Zahlungen, Erstattungen, Status, Stornierungen, Bestand und Änderungen hier. Nur lesen.',
      'Quem fez o quê, quando e porquê: pagamentos, reembolsos, estados, cancelamentos, stock e alterações feitas aqui. Só leitura.',
    ),
  },
  access: { read: isStaff('manager'), create: none, update: none, delete: none },
  defaultSort: '-createdAt',
  fields: [
    { name: 'user', type: 'relationship', relationTo: 'users', label: l('Personne', 'Person', 'Person', 'Pessoa') },
    {
      name: 'action',
      type: 'select',
      required: true,
      index: true,
      label: l('Action', 'Action', 'Aktion', 'Ação'),
      options: AUDIT_ACTIONS.map((value) => ({ value, label: AUDIT_LABELS[value] })),
    },
    { name: 'ref', type: 'text', index: true, label: l('Référence', 'Reference', 'Referenz', 'Referência') },
    { name: 'reason', type: 'text', label: l('Raison', 'Reason', 'Grund', 'Motivo') },
    // Named in the list by its cell and on the entry's page by "Changements" (GG-18), never as the raw slug.
    listOnly({ name: 'targetCollection', type: 'text', required: true, label: l('Où', 'Where', 'Wo', 'Onde'), admin: { components: { Cell: '@/components/admin/cells#CollectionCell' } } }),
    { name: 'docId', type: 'text', required: true, index: true, admin: { hidden: true } },
    // Raw data, read through "Changements" in words (GG-18): never a column, a filter or a field on screen.
    { name: 'before', type: 'json', label: l('Avant', 'Before', 'Vorher', 'Antes'), admin: { hidden: true, disableListColumn: true, disableListFilter: true } },
    { name: 'after', type: 'json', label: l('Après', 'After', 'Nachher', 'Depois'), admin: { hidden: true, disableListColumn: true, disableListFilter: true } },
    { name: 'changes', type: 'ui', admin: { components: { Field: '@/components/admin/audit-trail#AuditChanges' } } },
  ],
};

// Written only by lib/rate-limit.ts with a raw atomic upsert.
const rateLimits: CollectionConfig = {
  slug: 'rateLimits',
  dbName: 'rateLimits',
  admin: { hidden: true },
  access: { read: none, create: none, update: none, delete: none },
  custom: { ttl: { field: 'expiresAt', seconds: 0 } },
  timestamps: false,
  fields: [
    { name: 'key', type: 'text', required: true, unique: true },
    { name: 'count', type: 'number', required: true },
    { name: 'expiresAt', type: 'date', required: true },
  ],
};

// Written only by lib/numbering.ts (nextNumber), inside the transaction that inserts the numbered document.
const counters: CollectionConfig = {
  slug: 'counters',
  admin: { hidden: true },
  access: { read: none, create: none, update: none, delete: none },
  indexes: [{ fields: ['series', 'year'], unique: true }],
  timestamps: false,
  fields: [
    { name: 'series', type: 'text', required: true },
    { name: 'year', type: 'number', required: true },
    { name: 'last', type: 'number', required: true },
  ],
};

export const settingsCollections: CollectionConfig[] = [users, auditLogs, rateLimits, counters];
