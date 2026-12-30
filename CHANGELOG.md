# Journal des changements

Format : une entrée par phase livrée, des changements les plus récents aux plus anciens. Détail technique : `docs/ARCHITECTURE.md`.

## Factures : « Marquer comme payées » en un clic (2026-12)
- Nouvelle action groupée **« Marquer comme payées »**, disponible dans la barre de sélection :
  - de la liste des factures (Ventes › Factures) ;
  - du rapport « Suivi des factures clients ». Des cases à cocher sont ajoutées devant chaque facture non soldée, et une case en tête sélectionne toute la page.
- Pour chaque facture cochée, un paiement de **tout le reste à payer** est enregistré à la date, au mode, à la référence et sur le compte indiqués. Chaque facture reçoit son propre reçu, et le paiement passe en trésorerie et en validation comme un paiement saisi à la main.
- Utile pour les factures reprises du registre FNE, réglées depuis longtemps mais restées « En attente de paiement ».
- Contrôles :
  - les factures déjà payées, annulées ou en brouillon sont ignorées et listées ;
  - un paiement déjà en attente de validation est déduit, pour ne jamais payer deux fois ;
  - relancer l'action sur des factures déjà soldées ne fait rien ;
  - 200 factures au plus par opération.
- Chaque paiement et l'opération groupée sont tracés dans le journal d'audit.

## Suivi des factures : visibilité sur les paiements (2026-12)
- Nouvelle colonne **« Paiement »** juste après le n° de facture, visible sans faire défiler :
  - statut en couleur : Payée, Payée en partie, Échue avec le nombre de jours de retard, En attente ;
  - reste à payer, ou date du paiement pour une facture soldée ;
  - paiements en attente de validation.
- Nouvelles colonnes, aussi présentes dans les exports Excel, CSV et PDF : échéance, retard (jours), encaissé, à valider, dernier paiement, nombre de paiements, mode(s) et références de paiement.
- Indicateurs : **« Dont échu (en retard) »** et, s'il y en a, « Paiements à valider ».
- Filtre « Factures » : en plus de Toutes et Non soldées, **Échues (en retard)** et **Soldées**.
- Bouton **« Encaisser »** sur chaque facture non soldée : enregistre un paiement (montant, date, mode, référence, compte) sans quitter le rapport.
- La fenêtre « Modifier la facture » affiche l'historique des paiements : date, mode, référence, n° de reçu, montant, « à valider ».

## Suivi des factures : modification complète depuis le rapport (2026-12)
- Le crayon du rapport « Suivi des factures clients » ouvre une fenêtre **« Modifier la facture »** : n° de BC global (nouveau sur la facture), n° de BC client, date de réception, période facturée, et **les lignes** (désignation, unité, quantité commandée, quantité livrée, prix unitaire).
- **Factures reprises du registre FNE** (une seule ligne « Facture FNE n° … ») : le détail réel se saisit ligne par ligne, avec ajout et retrait de lignes. Le total HT des lignes doit rester celui de la facture certifiée : l'écart est affiché en direct et bloque l'enregistrement. La TVA et le TTC ne changent pas.
- Factures émises depuis Global Gest : désignations, unités et références se corrigent ; quantités et prix restent figés (ils sont comptabilisés : un avoir s'impose).
- Le client, le numéro, la date d'émission et les montants certifiés ne se modifient jamais. Chaque modification est tracée dans le journal d'audit.
- Le rapport affiche la quantité commandée et le restant des lignes sans commande reliée. Le n° de BC global est repris de la commande à la facturation.
- Migration `invoice_tracking_details` (BC global sur la facture, quantité commandée sur les lignes).

## Lisibilité et suivi des factures (2026-12)
- **Suivi des factures clients** (Rapports) :
  - **affichage par pages**, 50 factures par page par défaut (10 à 100 au choix). Les lignes d'une même facture restent sur la même page. Les indicateurs, la ligne « Total général » et les exports Excel, CSV et PDF portent toujours sur tout le rapport ;
  - les lignes d'une même facture sont **regroupées** : n° de facture, client, BC, dates, période et statut ne sont écrits qu'une fois ;
  - **modification depuis le rapport** (crayon en début de ligne) du n° de BC du client, de la date de réception et de la période facturée, même sur une facture émise ou payée. Ces informations ne touchent ni les montants ni la certification FNE. La réception ne peut pas précéder l'émission. Chaque modification est tracée dans le journal d'audit (droit « modifier les factures ») ;
  - lien direct vers la facture sur chaque ligne.
- **Mobile** : les listes s'affichent en cartes lisibles (libellé et valeur) au lieu d'un tableau qui déborde ; fil d'Ariane masqué, boutons d'action qui passent à la ligne, filtres de dates côte à côte.
- **Listes sur ordinateur** : les textes longs passent à la ligne au lieu d'élargir le tableau (17 pages débordaient en 1280 px, il en reste 3) ; dates et statuts ne se coupent jamais. Factures : le reste à payer est affiché sous le total TTC. Colonne « Envoi » en clair (« 12 déc. » / « Non envoyé »).
- **Fiche facture** : statut d'envoi en tête du bloc d'actions, une seule action principale (envoyer, puis encaisser), annuler et supprimer à l'écart.
- **Menu** : libellés courts (Ventes, Achats, Stock, Personnel…), sous-menus RH moins imbriqués, menu un peu plus étroit.
- **Vues d'ensemble** : cartes d'indicateurs de hauteur égale sur une grille qui s'adapte à la largeur ; liste « À traiter » de la flotte plus claire (pastille, badge « Urgent », lien).
- **Factures (PDF et aperçu)** : avec un seul taux de TVA, le tableau de ventilation disparaît au profit de « TVA (18 %) » ; unités accordées (« 26 sacs », « 1,5 tonne ») ; aperçu de l'éditeur sans colonne coupée.
- Détails : textes trop petits agrandis, boutons désactivés plus reconnaissables.

## Paramètres : personnalisation des documents (2026-12)
- **Nouvel onglet « Personnalisation »** dans Paramètres, qui remplace « Numérotation » (l'ancienne adresse y redirige).
- **Couleurs des documents** : couleur principale (bandeaux des tableaux, récapitulatif, intitulés) et couleur du texte, au choix parmi 8 teintes proposées ou en saisie libre (#RRGGBB), avec un **aperçu en direct** d'une facture. Bouton « Couleurs par défaut ».
  - Une couleur trop claire pour être lue sur le papier blanc est refusée. Le texte posé sur les bandeaux reste toujours lisible.
  - Les couleurs s'appliquent aux factures, devis, proformas, bons de commande et de livraison, avoirs, reçus, documents d'achat, bulletins de paie et fiches RH (PDF), ainsi qu'à l'aperçu « papier » de l'éditeur.
- **Numérotation** (factures, matricules des salariés, devis, clients, missions…) : en plus du préfixe, du nombre de chiffres, de l'année et de la remise à zéro annuelle :
  - **séparateur** au choix : FAC-2026-00001, FAC/2026/00001, FAC.2026.00001 ou FAC202600001 ;
  - **prochain numéro**, pour reprendre la suite d'une numérotation existante. Il ne peut jamais être inférieur ou égal au dernier numéro émis, pour éviter les doublons.
- Chaque modification est tracée dans le journal d'audit.
- **Correctif PDF** : un titre long (« Bon de commande fournisseur ») se réduit pour tenir sur une ligne à côté du logo ; s'il passe à la ligne, le numéro du document est imprimé dessous au lieu de le chevaucher.
- Migration `document_customization` (couleurs de l'entreprise, séparateur de numérotation).

## Transport : carte de transporteur (2026-12)
- **Nouveau type de document « Carte de transporteur »** dans Assurance et visite d'un véhicule : numéro de la carte (champ « N° de police / de carte / référence »), organisme, début de validité, échéance, coût.
- Sur le résumé du véhicule : numéro de la carte, statut (valide, bientôt expirée, expirée) et échéance.
- **Alertes** de la flotte 30 jours avant l'échéance, puis à expiration. La carte n'est pas exigée : un véhicule sans carte ne génère pas d'alerte et peut partir en mission.
- Migration `transport_card` (nouvelle valeur du type de document).

## RH : modification des contrats (2026-12)
- **Bouton « Modifier »** sur chaque ligne de l'historique des contrats (fiche salarié › Contrats) : type, dates de début et de fin, poste, salaire et notes se corrigent, par exemple un CDI saisi à tort avec une date de fin ou un salaire à 0.
- Contrôles : pas de chevauchement avec un autre contrat du salarié, fin après le début, date de fin obligatoire pour un CDD.
- Si le contrat corrigé est le plus récent, le **salaire de base et le poste** du salarié suivent (prochaines paies ; les bulletins déjà établis ne changent pas). Chaque correction est tracée dans le journal d'audit (avant → après).

## Transport : attelage tracteur + remorque (porte-char, plateau) (2026-12)
- **Nouvel encadré « Attelage »** sur la fiche d'un camion ou d'une remorque (Transport › Véhicules) : un porte-char ou un plateau, c'est **deux véhicules de plaques différentes**, un tracteur et une remorque, qu'on **attelle** à partir d'une date. Bouton « Atteler » (choix de la remorque depuis le tracteur, ou du tracteur depuis la remorque) et « Dételer » ; historique daté des attelages.
- La **typologie de l'ensemble** (Porte-char, Camion plateau…) se choisit à l'attelage ; par défaut c'est celle de la remorque.
- Un tracteur tire une seule remorque à la fois et une remorque n'est attelée qu'à un tracteur : un nouvel attelage termine la veille ceux en cours. Seuls les véhicules de type « Remorque » s'attellent.
- **Liste des véhicules** : « Attelé à CI-… · Porte-char » / « Tirée par CI-… » sous l'immatriculation ; le filtre Typologie trouve aussi le tracteur qui forme l'ensemble.
- **Missions** : on choisit le tracteur, la liste affiche son ensemble (« CI-4521-AB-01 + CI-5566-RM-01 (Porte-char) ») ; la remorque attelée est enregistrée sur la mission (mise à jour au départ réel), ne peut pas servir à deux missions en même temps, doit être en service et à jour d'assurance et de visite technique. Une remorque ne part plus seule en mission. Les missions apparaissent aussi sur la fiche de la remorque.
- Migration `vehicle_coupling` (nouvelle table cloisonnée par entreprise, colonne facultative « remorque » sur les missions).

## Transport : typologie des véhicules (2026-12)
- **Nouveau champ « Typologie »** sur la fiche véhicule, en plus du type général (Camion, Fourgon…) : *Camion benne*, *Camion 6×4*, *Tracteur routier*, *Camion citerne*… Facultatif.
- **Liste propre à l'entreprise**, gérée par le bouton **« Typologies »** de Transport › Véhicules : ajout, renommage, désactivation (une typologie désactivée n'est plus proposée mais reste affichée sur les véhicules qui la portent), nombre de véhicules par typologie. Le bouton « Ajouter les typologies courantes » pré-remplit la liste (benne, 4×2, 6×4, 8×4, tracteur, semi-remorque, citerne, plateau, porte-char, toupie, grue). Doublons refusés (majuscules et accents ignorés).
- La typologie apparaît dans la liste des véhicules (sous le type, avec un **filtre « Typologie »**), en tête de la fiche véhicule et dans l'**export Excel** des véhicules.
- Migration `vehicle_category` (nouvelle table cloisonnée par entreprise, colonne facultative sur les véhicules).

## RH : congés comptés en jours calendaires (2026-12)
- **Nouveau réglage « Décompte des congés »** (RH › Congés › Types de congé), pour toute l'entreprise : **jours calendaires** (tous les jours de la période, week-ends et fériés compris) ou **jours travaillés** (week-ends et fériés exclus, comportement par défaut inchangé).
- Il s'applique aux nouvelles demandes de congé (et à leur aperçu), à l'import des congés passés et au rapport RH mensuel ; les soldes suivent. Les congés déjà enregistrés gardent leur nombre de jours. Permissions, absences, arrêts maladie et **paie** ne changent pas (une absence non payée reste retenue sur les jours travaillés).
- **Ré-import correcteur** : un nouvel import des congés passés **corrige** les congés déjà enregistrés pour le même salarié aux mêmes dates (nombre de jours, type, motif) au lieu de les ignorer ; la prévisualisation indique ce qui change (« 15 → 19 jours »). À l'identique, la ligne reste ignorée. Utile pour recompter l'historique en jours calendaires.
- Migration `leave_calendar_days` (colonne à valeur par défaut).

## RH : import des congés passés (2026-12)
- **Nouvel import « Congés passés (historique) »** (bouton Importer de RH › Congés, ou Paramètres › Données ; modèle Excel téléchargeable) : salarié reconnu par ses colonnes **Nom** et **Prénom** (ou une seule colonne « Nom et prénoms », dans un ordre ou l'autre, accents et majuscules ignorés) ou par son **matricule** (facultatif), type de congé, dates de début et de fin, nombre de jours (facultatif : sinon calculé en jours travaillés, week-ends et fériés exclus), motif.
- Les congés sont enregistrés **directement approuvés**, sans circuit de validation ni notification ; ils comptent dans les jours pris et les **soldes** de leur année. Un congé à cheval sur deux années est **découpé par année**.
- Refusés à la prévisualisation : salarié ou type inconnu, date avant l'embauche, période sans jour travaillé, nombre de jours incohérent, chevauchement avec un congé existant ou une autre ligne du fichier ; à l'import, chevauchement avec une permission, une absence ou un arrêt maladie. **Rejouable** sans doublon. Réservé à qui peut valider les congés.

## Sécurité : code de connexion par e-mail sur un nouvel appareil (2026-12)
- À la connexion depuis un **ordinateur, téléphone ou navigateur jamais utilisé**, après le mot de passe, un **code à 6 chiffres est envoyé par e-mail** (valable 10 minutes, usage unique, 5 essais). L'e-mail indique l'appareil, l'adresse IP et l'heure, avec un lien pour changer de mot de passe si ce n'est pas vous. Écran : adresse masquée, bouton « Renvoyer le code » (au plus une fois par minute).
- Code validé : l'appareil est **reconnu pendant 30 jours** (plus de code). Changer ou réinitialiser son mot de passe fait oublier tous les appareils reconnus.
- Les comptes déjà protégés par une application d'authentification (2FA) n'en reçoivent pas. Coupé si `LOGIN_EMAIL_CODE=false`, et jamais exigé si les e-mails ne peuvent pas partir. Migration `login_email_code` (tables `LoginCode`, `TrustedDevice`).

## Interface : barre des familles de modules redessinée (2026-11)
- La barre verticale de gauche affiche une **icône SVG et un libellé** par famille (Accueil, Commerce, Finance, RH, Projets, Transport, Documents, Réglages) au lieu des codes « Com », « Fin », « Prj »… ; le **nom complet** apparaît en infobulle au survol et au clavier.
- Couleur de la famille sur l'icône seulement (fini les tuiles saturées et le texte blanc peu contrasté) ; entrée ouverte signalée par un fond teinté et une barre au bord gauche ; lisible en mode clair comme sombre.

## Clients : soldes antérieurs (dettes anciennes) (2026-11)
- **« Ajouter un solde antérieur »** sur la fiche client : une dette ancienne dont on ne connaît que le montant restant dû (date approximative, échéance facultative, référence facultative — « ANC-année-code client » par défaut —, libellé). Elle est rattachée au compte du client : encours, relances, suivi des factures, et elle se règle comme une facture (paiement simple, « Nouveau règlement », import des paiements). Annulable tant qu'aucun paiement n'est enregistré.
- **Correction** : les soldes d'ouverture (saisis sur la fiche client ou importés : factures clients et fournisseurs impayées) sont désormais marqués « repris » : le **rattrapage comptable ne les comptabilise plus** comme des ventes ou des achats nouveaux (ils l'auraient été, chiffre d'affaires et TVA compris), et une facture client reprise **ne peut plus être certifiée FNE** (elle aurait été déclarée à la DGI comme une nouvelle facture). La migration `opening_import_source` marque aussi ceux déjà importés (retrouvés par leur trace d'audit).

## Ventes : règlement d'un client sur plusieurs factures (2026-11)
- **Nouveau règlement** (Ventes › Paiements, ou « Enregistrer un règlement » sur la fiche client) : on choisit le client, on saisit le montant reçu, la date, le mode, la référence (chèque, virement…) et le compte crédité ; ses factures en attente s'affichent de la plus ancienne échéance à la plus récente avec leur reste à payer. On affecte un montant à chaque facture, à la main (bouton « Tout » par facture) ou avec « Répartir automatiquement » (des plus anciennes aux plus récentes).
- L'enregistrement exige que **tout le montant reçu soit réparti** et refuse un dépassement du reste à payer ; **tout ou rien** : une facture refusée n'en laisse aucune à moitié payée.
- Chaque facture reçoit sa part comme un paiement ordinaire (reçu numéroté, trésorerie, comptabilité, validation selon les droits, annulation part par part) ; les parts sont reliées (migration `payment_batch`, colonne facultative) et la liste des paiements indique « règlement de N factures ». Les factures FNE à centimes se soldent au franc près.

## Ventes : import des paiements clients par n° de facture FNE (2026-11)
- **Nouvel import « Paiements clients »** (bouton Importer de Ventes › Paiements, ou Paramètres › Données) : chaque ligne du fichier (Excel ou CSV) est rattachée à la facture dont le **numéro FNE** (ou le numéro Global Gest) figure dans la colonne « N° de facture FNE », puis enregistrée comme un paiement saisi à la main (reçu numéroté, trésorerie, comptabilité, validation selon les droits) : la facture passe « payée » ou « payée en partie ».
- Colonnes reconnues automatiquement : n° de facture, montant, date, mode de paiement (virement, chèque, espèces, mobile money — Orange, MTN, Moov, Wave —, carte ; libellés FNE acceptés), référence (n° de chèque, de virement), compte encaisseur (nom du compte dans Finance), notes. Modèle téléchargeable.
- **Contrôles** avant tout enregistrement (prévisualisation ligne par ligne) : facture introuvable, en brouillon, annulée ou déjà soldée ; montant supérieur au reste à payer (y compris en cumulant plusieurs lignes d'une même facture) ; mode ou compte inconnu ; doublon dans le fichier. **Rejouable** : un paiement déjà enregistré (même facture, date, montant et référence) est ignoré.
- **Correction (FCFA)** : une facture à centimes (factures reprises de la FNE, ex. 249 168,80) se solde avec un règlement au franc près (249 169 ou 249 168), à la saisie comme à l'import ; auparavant le paiement était refusé ou la facture restait « payée en partie » pour quelques centimes.

## « NCC » à la place d'« identifiant fiscal » (2026-11)
- Partout où l'appli parlait d'« identifiant fiscal », elle affiche désormais le sigle du pays : **NCC** en Côte d'Ivoire (NINEA au Sénégal, IFU au Burkina Faso et au Bénin, NIU au Cameroun, NIF au Mali, au Togo et au Niger ; « Identifiant fiscal » pour un pays sans sigle connu). Concerné : fiches et formulaires clients et fournisseurs, paramètres de l'entreprise, assistant de paramétrage, création de compte, exports Excel des clients et fournisseurs, et coordonnées du client ou du fournisseur sur les PDF et l'aperçu des documents (« NCC 7903120 X » au lieu de « ID fiscal 7903120 X »).
- Le sigle suit le pays du tiers s'il est renseigné (un fournisseur sénégalais garde son NINEA), sinon celui de l'entreprise. L'import Excel reconnaît aussi les colonnes « NINEA », « IFU », « NIU » ou « ID fiscal ».

## Achats : factures FNE reçues (2026-11)
- **Nouvelle page Achats › Factures FNE reçues** (et bouton sur la liste des factures fournisseur) : on y charge l'export Excel des factures **reçues** de l'espace FNE (colonnes « Entreprise » et « NCC de l'entreprise »). Les fournisseurs sont rapprochés par NCC puis par nom, les manquants créés ; chaque facture devient une facture fournisseur (n° interne et n° fournisseur = numéro FNE, la numérotation de l'entreprise n'est pas consommée).
- **Montants** : remise déduite, décimales parasites arrondies au franc, timbre de quittance (net à payer au-delà du TTC) sur une ligne à part. **Payé / à payer** : mode de paiement « espèces » → payée ; sinon à payer, échéance lue dans les mentions ou le pied de page du fournisseur (« ÉCHÉANCE jj/mm/aaaa »), à défaut selon son délai de paiement.
- **Avoirs** : un avoir qui rembourse entièrement sa facture l'annule (y compris d'un export à l'autre) ; un avoir partiel ou sans facture d'origine connue est signalé, jamais appliqué automatiquement. **Proformas** ignorées.
- **Garde-fous** : aucune écriture comptable ni mouvement de trésorerie ou de stock (colonne `importSource`, ignorée par le rattrapage comptable) ; ré-importable sans doublon ; refus d'un export adressé à une autre entreprise (NCC du client différent du NCC de l'entreprise) ; le registre FNE des **ventes** refuse désormais l'export des factures reçues (qui aurait été compté comme chiffre d'affaires), et inversement.
- Migration `supplier_bill_import_source` (colonne facultative). Essai sur un export réel : 27 documents, 24 factures, 15 fournisseurs, 3 factures annulées par leur avoir, ré-import sans doublon.

## Ventes : suivi des factures clients par bon de commande du client (2026-11)
- **Nouveau rapport « Suivi des factures clients »** (Rapports › Ventes et clients ; raccourcis « Suivi des factures » sur la fiche client et la liste des factures) : une ligne par ligne de facture émise avec n° de facture, n° de BC global, n° de BC du client, dates d'émission et de réception, période, désignation, quantités commandée / livrée / restante, unité, PU, montants HT, TVA, TTC, statut (« En attente de paiement », « Payée en partie », « Payée », « Échue »), paiement et solde (avoirs déduits). Filtres : dates, client, projet, agence, « non soldées ». Exports Excel, CSV et PDF ; filtré sur un client, le titre reprend son nom et son NCC (« Factures SIBM / NCC : … »).
- **Quantité restante cumulée** : reste à facturer sur la ligne de commande après chaque facture, toutes factures émises de la ligne comprises (même hors période affichée).
- **Commande client** : n° du bon de commande du client et n° de BC global (marché cadre). **Facture client** : n° de BC du client (repris de la commande), date de réception par le client et période facturée (mois). Visibles sur les fiches ; recherche par n° de BC client dans les listes de commandes et de factures.
- **Corrections** : modifier un brouillon de facture (client ou fournisseur) créé depuis une commande ne perd plus son lien avec les lignes de la commande (quantités facturées conservées).
- Rapports à l'écran : montants, quantités, dates et numéros de pièce ne sont plus coupés sur plusieurs lignes.
- Migration `customer_invoice_tracking` (colonnes facultatives).
- **Vercel : seule la branche `main` est déployée automatiquement** (`vercel.json`, `git.deploymentEnabled`). Les branches de travail n'ont pas de base de données « Preview » : leurs déploiements échouaient systématiquement à l'étape des migrations.

## RH : liaison avec la paie, alertes, rapports (2026-11)
- **Liaison RH → paie, désactivée par défaut** (Paie › Éléments RH) : permissions non rémunérées, absences marquées « retenue sur salaire », heures supplémentaires (taux affecté, heures de référence à fixer), retenue mensuelle des avances. Aperçu avant validation ; consommation enregistrée seulement à la validation de la campagne, défaite à son annulation ; jamais de double paiement ni de double déduction. Les arrêts maladie ne sont jamais retenus.
- **Alertes et échéances** et **Rapports RH** (rapport mensuel consolidé, soldes de congés, exports) ; **historique des droits à congés** dans la fiche salarié.
- Migration `hr_payroll_link`. Voir `docs/RH-REGISTRES.md`.

## RH : registres des accidents, permissions, absences et retards (2026-11)
- **Menu RH regroupé** en rubriques repliables (Vue d'ensemble, Personnel, Temps et absences, Santé et sécurité).
- **Accidents de travail** : dossier numéroté, accidents de trajet et de mission, déclaration CNPS suivie, arrêt de travail, pièces (Documents), alertes de dossier incomplet, clôture, archivage (jamais de suppression), historique et consultations tracées, fiche PDF, export, tableau de bord.
- **Permissions** (distinctes des congés) : types configurables, journalières ou horaires (y compris sur deux journées), brouillon → validation par le moteur « Validations » → présences ; refus des chevauchements avec congés, absences et autres permissions.
- **Absences** : motifs configurables, validation administrative optionnelle, justificatifs, historique, absences répétées signalées (aucune retenue ni sanction automatique).
- **Retards** : calcul automatique selon l'horaire de référence, import depuis les présences, justification, statistiques mensuelles, retards récurrents, export Excel/PDF.
- **Paramètres RH** (horaires, tolérance, seuils, délai d'alerte d'accident — aucun délai légal présumé). Nouveaux droits : `hr.accident.*`, `hr.timeoff.*`, `hr.absence.*`, `hr.lateness.*`.
- **Arrêts maladie** (suivi administratif, aucune donnée médicale) : prolongations historisées, reprise effective, alertes de reprise, intégration aux présences et aux contrôles de chevauchement. Migration `hr_sick_leave_assignments`.
- **Registre du personnel** : vue de gestion tirée des fiches (export Excel/PDF sans salaire), statut professionnel, **historique daté des affectations** (poste, service, agence, responsable).
- **Heures supplémentaires** (taux de majoration paramétrables, validation hiérarchique), **avances et acomptes** (régularisation, remboursements, aucune double déduction possible), **sanctions disciplinaires** (suivi de procédure confidentiel, types configurables, jamais automatique), **visites médicales** (suivi administratif, rappels), **équipements et EPI** (fiche de remise PDF, alertes, lien facultatif au stock). Migration `hr_admin_registers`.
- Voir `docs/RH-REGISTRES.md` (mode d'emploi, règles à valider juridiquement, ce qui n'est pas encore livré). Migration `hr_registers`.

## Registre FNE intégré aux ventes : clients, factures et avoirs (2026-11)
- **Bouton « Intégrer aux ventes »** (Ventes › Registre FNE, après l'import) : crée dans Global Gest les clients, les factures et les avoirs de l'export de la DGI. Une fenêtre de confirmation explique exactement ce qui va se passer.
- **Clients** : rapprochés par NCC puis par nom ; seuls les manquants sont créés (limite de clients de l'offre respectée).
- **Factures et avoirs** : numéro = numéro FNE (la numérotation de l'entreprise n'est pas consommée) ; l'export ne contenant que les totaux, une seule ligne « Facture FNE n° … » avec le taux de TVA déduit (18 / 9 / 0 %). Les avoirs sont rattachés à leur facture d'origine et réduisent son solde.
- **L'utilisateur gère le payé / impayé** : factures émises, à encaisser, **sans date d'échéance** (aucune alerte « facture échue » en rafale), marquées envoyées ; il enregistre lui-même les paiements comme d'habitude.
- **Garde-fous** : aucune écriture comptable (le « rattrapage » de la Comptabilité ignore ces documents, colonne `importSource`), aucun mouvement de stock, aucun encaissement ; marqués « certifiés FNE », ils ne sont jamais renvoyés à la DGI ; une facture déjà présente (certifiée depuis Global Gest) est rattachée, jamais doublée ; ré-exécutable sans risque.
- **Pas intégrés** : les proformas (pas des ventes) ; un avoir dont la facture d'origine est introuvable est laissé de côté jusqu'à l'import d'un export plus ancien.
- Migration `fne_registry_integration` (colonnes facultatives). Essai sur un export réel : 592 factures, 52 avoirs, 31 clients en 3 s, relance sans doublon, total net conforme (3 174 063 496 FCFA TTC), comptabilité inchangée.

## Registre FNE : suivi du chiffre d'affaires à partir de l'export de la DGI (2026-11)
- **Pourquoi un import** : l'API de la DGI ne permet que d'envoyer (certifier) des documents, pas de les relire. L'export Excel de l'espace FNE est donc la seule source pour retrouver ce qui a déjà été certifié, y compris hors de Global Gest.
- **Ventes › Registre FNE** (visible quand `FNE_ENABLED=true`) : import de l'export, puis chiffre d'affaires HT / TVA / TTC, graphique par mois, détail par mois, principaux clients, mode de paiement et liste des documents. La période suit l'année choisie en haut de l'écran (ou la pastille de date).
- **Règles** : facture (sous-type « normal ») = +, avoir (« refund ») = −, proforma = jamais comptée. Les bordereaux d'achat sont ignorés (ce n'est pas du chiffre d'affaires).
- **Ré-importable** : la clé de dédoublonnage est le numéro FNE (« Référence »), pas le jeton, qui est parfois partagé entre un avoir et des proformas. Un export plus récent n'ajoute que les documents nouveaux. Un avoir exporté sans numéro propre est gardé sous une clé stable (facture d'origine + date) et signalé.
- **Sans effet de bord** : le registre ne crée ni facture, ni écriture comptable, ni créance, ni mouvement de stock. Table `FneRegistryEntry` (migration `fne_registry`), isolée par entreprise (RLS).
- Essai sur un export réel de 657 lignes : import en moins d'une seconde, second passage sans doublon, totaux conformes au fichier.

## Installer l'application : un bouton visible (2026-11)
- **Avant** : l'invite d'installation n'existait que dans Paramètres › Notifications, introuvable pour un utilisateur.
- **Maintenant** : bouton « Installer l'app » dans l'en-tête (quand le navigateur propose l'installation, et sur iPhone), entrée « Installer l'application » dans le menu du compte, et bandeau fermable sur le tableau de bord (surtout pour le téléphone).
- **Quand l'installation en un geste n'est pas possible** (iPhone, Safari, Firefox…), une fenêtre explique la marche à suivre selon l'appareil. Rien ne s'affiche si l'application est déjà installée.
- L'invite du navigateur n'étant émise qu'une fois, elle est captée une seule fois et partagée à tout l'écran (`InstallProvider`).

## Facture normalisée électronique (FNE, Côte d'Ivoire) (2026-11)
- **Fermée par défaut** : tant que la DGI n'a pas autorisé le raccordement, la FNE est invisible et inactive ; la variable `FNE_ENABLED=true` l'ouvre.
- **Raccordement par API** à la plateforme FNE de la DGI (procédure d'interfaçage de mai 2025) : Paramètres › **FNE (DGI)** — environnement test ou production, clé API **chiffrée** (jamais renvoyée au navigateur), point de vente, établissement, messages, code d'exonération pour la TVA 0 % (TVAC / TVAD), solde de stickers.
- **Factures** : certification automatique à l'émission (ou manuelle depuis la fiche), type de client (B2B/B2C/B2G/B2F, proposé d'après la fiche client) et mode de paiement choisis à l'émission. Numéro FNE, lien de vérification et **QR code imprimés sur le PDF**.
- **Avoirs** : certifiés sur les articles de la facture d'origine certifiée (API « refund »).
- **Fiabilité** : un refus ou une panne de la FNE n'annule jamais l'émission ; l'état est enregistré (certifiée / refusée / incertaine) avec son motif et la certification se relance depuis la fiche. Réservation atomique : jamais deux certifications pour la même facture. Après une panne réseau (issue incertaine), une confirmation est demandée avant de réessayer. Une facture certifiée ne peut plus être annulée (avoir obligatoire).
- Limites : lignes négatives (déduction d'acompte) et taux de TVA autres que 18 / 9 / 0 % non transmis ; bordereau d'achat de produits agricoles (API #3) et reçus normalisés (RNE) non pris en charge ; factures en XOF uniquement.

## Paramétrage du dossier de l'entreprise à la première connexion (2026-11)
- **Parcours en 4 étapes** pour l'administrateur invité par le Super Admin : Identification, Dossier fiscal, Dossier social, Équipe. Page `/app/parametrage`, proposée une seule fois à la première connexion de l'administrateur, puis accessible à tout moment (Paramètres › « Dossier (fiscal et social) »).
- **Chaque étape s'enregistre séparément** et peut être passée. « Passer pour l'instant » ne redirige plus l'administrateur, mais un rappel reste affiché sur le tableau de bord jusqu'à « Terminer le paramétrage ».
- **Nouveaux champs** (migration `company_setup_profile`) : sigle, commune, code postal, activité, référentiel comptable, régime fiscal, date de début d'activité, fréquence de TVA, ROF TVA, TVA intracommunautaire, direction régionale et service des impôts, NTD, numéro de caisse sociale, taux de prestation familiale et d'accident du travail, secteur de salaires minima. L'identifiant fiscal (NCC), le RCCM et le capital existaient déjà.
- **Étape Équipe** : le panneau Utilisateurs existant (invitation par e-mail avec rôle, changement de rôle).
- Réservé au droit « modifier l'entreprise » (l'administrateur l'a d'office). Les entreprises déjà terminées ne sont pas touchées ; celles créées par le Super Admin sans paramétrage le voient à la première connexion de leur administrateur.
- Testé : enregistrement des trois sections, champs vides à NULL, « passer » et « terminer » (une seule fois), isolation entre entreprises, validations.

## Page d'accueil repensée : concrète, avec le vrai produit (2026-11)
- **Constat** : la page ressemblait à un modèle de site de logiciel (promesses vagues, 17 sections, maquette aux faux chiffres). Elle passe à 12 sections, toutes appuyées sur des fonctions qui existent.
- **Nouveau message** : « Du devis à la comptabilité, sans ressaisir une seule ligne » (page, titre du site, aperçu au partage, pied de page, écran de connexion).
- **Héros sombre** au quadrillage de la marque, avec une **vraie capture** du produit (encaissements : espèces, Mobile Money, virement, chèque) à la place de la maquette.
- **Un seul flux** : quatre onglets (devis, facture, encaissement, comptabilité), une capture réelle par étape, « ce que vous faites » et « ce que Global Gest fait à votre place ». Navigation au clavier (flèches, Début, Fin).
- **Sur le terrain** : scan de code-barres, photo de justificatif, création en un geste, installation sur l'écran d'accueil, avec une capture mobile.
- **Pour votre métier** : commerce, BTP et chantiers, transport, services, avec les fonctions réelles de chaque module ; **reprise des données** depuis Excel ou CSV.
- **Retirés** : constat, solution, étapes, avantages, secteurs, bloc « Intelligence » et profils illustratifs (génériques), pays défilants, maquette fictive.
- Captures prises sur le compte de démonstration (noms de personnes remplacés par des noms fictifs), en WebP léger dans `public/landing/` (≈ 490 Ko pour les six).

## Nouvelle identité : Global Gest (2026-11)
- **Nouveau nom, nouveau logo, nouvelle palette « Vert & Marine »** tirée du logo : vert menthe #00D098 et marine #000D20, en thème clair comme en thème sombre. Contrastes AA vérifiés : le vert du logo étant trop clair pour du texte sur blanc, les boutons et liens du thème clair utilisent un vert plus profond (#00805C, #007A58) ; en thème sombre, c'est le vert du logo qui porte l'action.
- **Remplacé partout** : interface, e-mails, PDF (en-têtes verts, « Document généré par Global Gest »), exports Excel, aperçu des documents, pages publiques et légales, manifeste de l'application installable, icônes, service worker, nom affiché dans les applications d'authentification (2FA), graphiques et pastilles de modules.
- **Logo** : le « G » et le nom sont extraits de l'image source (`assets/brand/global-gest-logo-source.webp`) par `node scripts/make-brand-assets.mjs`. Le nom sert de masque : il prend la couleur du thème (blanc en sombre, marine en clair) avec la typographie exacte du logo. Un original vectoriel (SVG) donnerait un résultat encore plus net.
- **Aperçu au partage** (Open Graph et Twitter) : image 1200 × 630 et titre quand le lien est partagé (WhatsApp, Facebook, LinkedIn…).
- Les fichiers de sauvegarde nocturne s'appellent désormais `global-gest-….dump.gpg`.
- **Inchangé volontairement** : les noms techniques (base et rôles `afrigest_app` / `afrigest_backup`, paquet npm, comptes de démonstration), dont le renommage casserait la base en service.

## Sauvegarde nocturne hors fournisseur (2026-11)
- **Workflow `backup.yml`** (inactif tant que `BACKUP_ENABLED` n'est pas « true ») : chaque nuit, export de la base, contrôle (une sauvegarde vide est refusée), chiffrement GPG AES-256 vérifié par déchiffrement, envoi dans un stockage S3 externe, suppression des sauvegardes de plus de 30 jours (7 toujours conservées).
- **Compte de sauvegarde en lecture seule** `afrigest_backup` (`npm run db:backup-role`) : c'est son mot de passe, et non celui du propriétaire de la base, qui est confié à GitHub. Testé : lecture de toutes les lignes avec `app.bypass_rls`, aucun droit d'écriture, ni superutilisateur ni BYPASSRLS.
- **Correction de la procédure manuelle** (docs/EXPLOITATION.md §3) : l'isolation entre entreprises étant forcée même pour le propriétaire, l'ancien `pg_dump` échouait ou ne ramenait aucune entreprise. Nouvelle commande (`PGOPTIONS`, `--enable-row-security`, `--file`) et restauration avec création préalable des rôles.
- `npm run secrets` génère aussi `BACKUP_DB_PASSWORD` et `BACKUP_PASSPHRASE`. Dépôt public : le workflow masque les identifiants et n'affiche aucun chiffre métier.

## Phase 8 — Durcissement, performances, documentation (2026-10)

**Inscriptions** : nouveau mode **validation par le Super Admin** (aucun e-mail requis), réglable sans redéploiement dans la console (Inscriptions) ; le compte reste en attente jusqu'à validation ou refus. En mode « validation par le Super Admin », la confirmation d'e-mail n'est plus exigée à la connexion. Une panne d'envoi d'e-mail à l'inscription ne laisse plus de compte bloqué ni d'erreur : le compte passe en attente de validation, et les comptes déjà bloqués se débloquent depuis la console. « Mot de passe oublié » ne révèle plus l'existence d'un compte en cas d'échec d'envoi d'e-mail.

**Sécurité**
- CSP **à nonce par requête** (aucun `unsafe-inline`/`unsafe-eval` côté scripts en production), en-têtes COOP/CORP, `global-error`.
- **Limitation de débit partagée** en base (table `RateLimitBucket`) : efficace sur serverless, avec repli en mémoire.
- Vérification de configuration (`checkEnv`) au démarrage et via `/api/health` (noms seulement, jamais de valeur).
- Délais de transaction Prisma relevés (attente 10 s, exécution 20 s) : fin des erreurs « transaction expirée » sous charge.
- Audit des dépendances documenté (`docs/SECURITE.md`).

**Performances** (mesurées sur un build de production avec 30 ms de latence base)
- Pages de liste ≈ 1,0 s → ≈ 0,5 s ; tableau de bord ≈ 3,2 s → ≈ 1,7 s.
- Chargement du contexte en une seule étape de lectures parallèles ; compteurs de la barre latérale chargés après l'affichage ; widgets regroupés en 5 transactions parallèles ; graphiques chargés à la demande ; offres publiques en cache 60 s.
- 41 index sur clés étrangères (migration `phase8_indexes`) + test `db-hygiene` contre les régressions.
- `/api/health` mesure la latence vers la base.

**Accessibilité** : audit axe-core (WCAG 2.1 AA) sur l'accueil, la connexion et 4 écrans de l'application ; contraste du vert, structure de liste, rôles ARIA corrigés.

**Documentation** : `DEPLOIEMENT`, `SECURITE`, `EXPLOITATION`, `CONTRIBUER`, `PERMISSIONS` (générée et vérifiée par un test), README.

**Déploiement** : script `vercel-build` (migrations automatiques avant la construction), `vercel.json` (région, cron des alertes).

## RH : calendrier de travail, congés corrigés, tableaux de bord (2026-10)
- **Jours fériés** par entreprise (page RH › Jours fériés) : ajout, suppression, génération des fêtes fixes et des fêtes liées à Pâques pour la Côte d'Ivoire et le Sénégal (autres pays : fêtes communes à compléter). Les fêtes musulmanes dépendent de la lune et d'un décret : elles se saisissent chaque année. Droit `hr.holiday.manage`.
- **Semaine travaillée** configurable (lundi-vendredi par défaut, samedi possible). Elle et les jours fériés alimentent **le décompte des congés ET le prorata de la paie** : jusqu'ici un férié comptait comme jour ouvré (congé décompté trop long, jours non payés et base du mois faux).
- **Droit à congés** : droit annuel proratisé l'année d'arrivée ou de départ (au demi-jour) ; **acquisition progressive** (on ne pose que ce qui est constitué à la fin de la période) ou à l'avance ; **report** des jours non pris avec plafond et date limite d'utilisation, consommé avant le droit de l'année. Réglable par type de congé.
- **Indicateurs RH** : effectif, mouvements, rotation, ancienneté, pyramide des âges, motifs de départ, absentéisme (jours pointés), congés, masse salariale réelle (paies validées) ou estimée — salaires réservés aux droits contrats / paie.
- **Suivi des congés** : calendrier d'absences du mois (jours fériés et week-ends marqués, congés en attente hachurés), pic d'absence, demandes à valider, soldes de chaque salarié triés du plus bas au plus haut.

## Mobile : application installable, barre du bas, scan, photo, push (2026-10)
- **Application installable (PWA)** : manifeste, icônes (aussi favicon et icône iPhone), service worker. Hors connexion, une page claire s'affiche ; **aucune donnée d'entreprise n'est mise en cache** sur l'appareil.
- **Barre de navigation du bas** (téléphone) : Accueil, module principal, bouton « + » de gestes rapides (devis, facture, commande, scan, photo de justificatif, achats — selon les droits et modules), Alertes, Menu. Cibles tactiles de 44 px sur écran tactile.
- **Scan de code-barres** par la caméra (détecteur natif, ZXing en repli, saisie manuelle en secours) : ouvre la fiche produit, remplit la recherche des produits, ou ajoute l'article dans un devis / une commande / une facture.
- **Photo de justificatif** (`/app/capture`) : dépense créée en brouillon avec la photo (compressée sur l'appareil) rattachée dans les Documents.
- **Notifications push** (Web Push / VAPID) : inscription par appareil, test, préférence « Push » par type d'événement, distribution juste après la requête puis par la tâche planifiée, nettoyage des appareils disparus. Adresses limitées aux services push connus (anti-SSRF). Variables `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`npm run push:keys`).
- Politique de permissions : `camera=(self)` (nécessaire au scan et à la photo).

## Ventes : envoi, lien public, acomptes, récurrence, tarifs (2026-10)
- **Envoi par e-mail** des devis et des factures (PDF en pièce jointe + lien de consultation), journal des envois, colonne « Envoi » et chiffre « Factures non envoyées ». Droits `sales.quote.send` et `finance.invoice.send`.
- **Lien public** `/p/<secret>` (192 bits, révocable, sans compte) : consultation, PDF et, pour un devis, **acceptation ou refus en ligne** (nom, commentaire, adresse IP journalisés ; notification aux commerciaux ; une seule réponse).
- **Factures d'acompte** depuis un devis ou une commande (pourcentage ou montant TTC, réparti par taux de TVA) ; la facture finale **déduit** les acomptes par des lignes négatives.
- **Factures récurrentes** (mensuel à annuel) : modèle créé depuis une facture, brouillon ou émission + envoi automatiques, rattrapage des échéances manquées, tâche planifiée `/api/cron/recurring` (05 h UTC).
- **Listes de prix par client** : tarif par produit, proposé à la saisie des devis, commandes et factures ; rattachée depuis la fiche client. Droit `sales.pricelist.manage`.
- Déploiement : `vercel-build` synchronise désormais le catalogue de permissions (`scripts/sync-catalog.ts`) ; les rôles issus d'un gabarit reçoivent les NOUVELLES permissions prévues par leur gabarit (les personnalisations existantes ne sont pas touchées).

## Nouvelle interface : coque et listes (2026-10)
Barre du haut (pays, entreprise, année d'affichage), rail d'icônes par famille de modules, menu latéral clair à sous-menus dépliables (les onglets de module disparaissent), titres avec fil d'Ariane, police sans empattement. Listes : cartes de chiffres (Ventes), filtres en pastilles (statut, dates), cases à cocher, export CSV de l'affichage ou de la sélection, pagination « Page X sur N » avec choix du nombre de lignes. L'année d'affichage filtre les listes de Ventes, d'Achats (sauf fournisseurs), les dépenses, les mouvements de trésorerie et les prospects ; cartes de chiffres sur les listes de Ventes, d'Achats, de Finance et sur les prospects ; cases à cocher et export CSV sur toutes les listes en tableau.

## Devis, commandes et factures : nouvelle présentation (2026-10)
Même éditeur en deux volets pour les devis, les commandes et les factures (onglets En-tête / Produits / Paiement et mentions / Options avec, selon le document, agence, centre de coûts, projet ou entrepôt ; aperçu « papier » en direct) ; page de détail qui montre le document tel qu'il sera imprimé ; PDF refondu pour tous les documents commerciaux (logo, émetteur/client, tableau à en-tête orange, détail de TVA, récapitulatif avec « Net à payer », cadre « Bon pour accord »).

## Palette « Orange & Bleu », style corporate (2026-10)
Orange vif (action, accent) nuancé de bleu marine et de bleu vif, fond blanc, **aucun motif décoratif** (aplats unis, un simple filet orange), contrastes AA, mode sombre assorti ; série de graphiques bleu / orange. Précédemment : refonte « Terre d'Afrique » (vert forêt / terracotta / ocre) avec titres en serif, motifs de tissu (retirés depuis), ombres décalées ; barre de navigation tissée, transition de thème en cercle, animations (désactivées si l'utilisateur demande moins de mouvement).

## Phase 6 — Extensions : Flotte, Contraventions, Chantiers (2026-10)
Véhicules, chauffeurs, missions, carburant, entretiens, assurances et visites, coûts et rentabilité ; contraventions avec déduction du chauffeur et analyse des récidives ; chantiers (budget, équipe, engins, matériaux sortis du stock réel, sous-traitants, rapports journaliers). 395 tests.

## Phase 5 — Pilotage (2026-10)
Audit consultable, recherche globale, notifications, workflows à chaînes de validation, 11 puis 14 rapports avec exports Excel/CSV/PDF, import/export. 359 tests.

## Phase 4 — RH, Paie, Projets, GED, organisation (2026-10)
Agences et centres de coûts, RH (contrats, congés, présences), paie paramétrable, projets et temps, GED (versions, SHA-256, accès filtrés). 284 tests.

## Phase 3 — Cœur ERP (2026-10)
CRM, ventes et facturation, achats, stock, finance, comptabilité SYSCOHADA, tableau de bord. 225 tests.

## Phases 1 et 2 — Fondations, site public, onboarding (2026-10)
Authentification (2FA, sessions révocables), multi-entreprises, isolation en 3 couches (RLS), RBAC dynamique, modules et offres, Super Admin, site public et assistant de création d'entreprise. 87 tests.
