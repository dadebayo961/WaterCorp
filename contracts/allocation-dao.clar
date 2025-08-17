;; AllocationDAO Contract
;; Clarity v2
;; Implements decentralized governance for water allocation policies using token-weighted voting
;; Integrates with WaterToken contract for stake verification

;; Error codes
(define-constant ERR-NOT-AUTHORIZED u200)
(define-constant ERR-INSUFFICIENT-STAKE u201)
(define-constant ERR-PROPOSAL-EXISTS u202)
(define-constant ERR-NO-PROPOSAL u203)
(define-constant ERR-VOTING-CLOSED u204)
(define-constant ERR-QUORUM-NOT-MET u205)
(define-constant ERR-PAUSED u206)
(define-constant ERR-ZERO-ADDRESS u207)
(define-constant ERR-INVALID-DEADLINE u208)
(define-constant ERR-ALREADY-VOTED u209)
(define-constant ERR-INVALID-POLICY u210)
(define-constant ERR-INVALID-ID u211)

;; Constants
(define-constant MIN-STAKE-TO-PROPOSE u1000) ;; Minimum staked tokens to propose
(define-constant VOTING_PERIOD u1440) ;; ~1 day in blocks (10-min blocks)
(define-constant QUORUM-PERCENT u50) ;; 50% of total staked tokens required for quorum
(define-constant MAX-PROPOSAL-LENGTH u1000) ;; Max chars in proposal description
(define-constant WATER-TOKEN-CONTRACT .water-token) ;; Reference to WaterToken contract in same project

;; Data variables
(define-data-var admin principal tx-sender)
(define-data-var paused bool false)
(define-data-var total-votes-cast uint u0)
(define-data-var policy-counter uint u0)

;; Data maps
(define-map proposals
  { proposal-id: uint }
  {
    proposer: principal,
    description: (string-ascii 1000),
    yes-votes: uint,
    no-votes: uint,
    start-block: uint,
    end-block: uint,
    executed: bool,
    policy-id: uint
  }
)
(define-map votes { proposal-id: uint, voter: principal } { vote: bool })
(define-map active-policies { policy-id: uint } { description: (string-ascii 1000), active: bool })

;; Private helper: check if admin
(define-private (is-admin)
  (is-eq tx-sender (var-get admin))
)

;; Private helper: ensure not paused
(define-private (ensure-not-paused)
  (asserts! (not (var-get paused)) (err ERR-PAUSED))
)

;; Private helper: check stake from WaterToken Contract
(define-private (get-staked-balance (account principal))
  (contract-call? WATER-TOKEN-CONTRACT get-staked account)
)

;; Private helper: validate proposal description
(define-private (is-valid-description (description (string-ascii 1000)))
  (and (> (len description) u0) (<= (len description) MAX-PROPOSAL-LENGTH))
)

;; Private helper: validate ID
(define-private (is-valid-id (id uint))
  (and (> id u0) (<= id (var-get policy-counter)))
)

;; Transfer admin rights
(define-public (transfer-admin (new-admin principal))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (asserts! (not (is-eq new-admin 'SP000000000000000000002Q6VF78)) (err ERR-ZERO-ADDRESS))
    (var-set admin new-admin)
    (ok true)
  )
)

;; Pause/unpause the contract
(define-public (set-paused (pause bool))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (var-set paused pause)
    (ok pause)
  )
)

;; Create a new proposal
(define-public (create-proposal (description (string-ascii 1000)) (duration uint))
  (begin
    (ensure-not-paused)
    (let
      (
        (proposer tx-sender)
        (staked (unwrap! (get-staked-balance proposer) (err ERR-NOT-AUTHORIZED)))
        (proposal-id (+ (var-get policy-counter) u1))
        (end-block (+ block-height duration))
      )
      (asserts! (>= staked MIN-STAKE-TO-PROPOSE) (err ERR-INSUFFICIENT-STAKE))
      (asserts! (is-valid-description description) (err ERR-INVALID-POLICY))
      (asserts! (and (> duration u0) (<= duration VOTING_PERIOD)) (err ERR-INVALID-DEADLINE))
      (asserts! (is-none (map-get? proposals { proposal-id: proposal-id })) (err ERR-PROPOSAL-EXISTS))
      (map-set proposals
        { proposal-id: proposal-id }
        {
          proposer: proposer,
          description: description,
          yes-votes: u0,
          no-votes: u0,
          start-block: block-height,
          end-block: end-block,
          executed: false,
          policy-id: proposal-id
        }
      )
      (var-set policy-counter proposal-id)
      (ok proposal-id)
    )
  )
)

;; Vote on a proposal
(define-public (vote (proposal-id uint) (vote-for bool))
  (begin
    (ensure-not-paused)
    (asserts! (is-valid-id proposal-id) (err ERR-INVALID-ID))
    (let
      (
        (voter tx-sender)
        (staked (unwrap! (get-staked-balance voter) (err ERR-NOT-AUTHORIZED)))
        (proposal (unwrap! (map-get? proposals { proposal-id: proposal-id }) (err ERR-NO-PROPOSAL)))
      )
      (asserts! (>= staked u1) (err ERR-INSUFFICIENT-STAKE))
      (asserts! (< block-height (get end-block proposal)) (err ERR-VOTING-CLOSED))
      (asserts! (is-none (map-get? votes { proposal-id: proposal-id, voter: voter })) (err ERR-ALREADY-VOTED))
      (map-set votes { proposal-id: proposal-id, voter: voter } { vote: vote-for })
      (map-set proposals
        { proposal-id: proposal-id }
        (merge proposal
          {
            yes-votes: (if vote-for (+ (get yes-votes proposal) staked) (get yes-votes proposal)),
            no-votes: (if vote-for (get no-votes proposal) (+ (get no-votes proposal) staked))
          }
        )
      )
      (var-set total-votes-cast (+ (var-get total-votes-cast) staked))
      (ok true)
    )
  )
)

;; Execute a proposal
(define-public (execute-proposal (proposal-id uint))
  (begin
    (ensure-not-paused)
    (asserts! (is-valid-id proposal-id) (err ERR-INVALID-ID))
    (let
      (
        (proposal (unwrap! (map-get? proposals { proposal-id: proposal-id }) (err ERR-NO-PROPOSAL)))
        (total-staked (unwrap! (contract-call? WATER-TOKEN-CONTRACT get-total-supply) (err ERR-NOT-AUTHORIZED)))
        (quorum-threshold (/ (* total-staked QUORUM-PERCENT) u100))
        (total-votes (+ (get yes-votes proposal) (get no-votes proposal)))
      )
      (asserts! (>= block-height (get end-block proposal)) (err ERR-VOTING-CLOSED))
      (asserts! (not (get executed proposal)) (err ERR-NO-PROPOSAL))
      (asserts! (>= total-votes quorum-threshold) (err ERR-QUORUM-NOT-MET))
      (asserts! (> (get yes-votes proposal) (get no-votes proposal)) (err ERR-QUORUM-NOT-MET))
      (map-set proposals
        { proposal-id: proposal-id }
        (merge proposal { executed: true })
      )
      (map-set active-policies
        { policy-id: (get policy-id proposal) }
        { description: (get description proposal), active: true }
      )
      (ok true)
    )
  )
)

;; Emergency cancel proposal
(define-public (cancel-proposal (proposal-id uint))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-valid-id proposal-id) (err ERR-INVALID-ID))
    (let ((proposal (unwrap! (map-get? proposals { proposal-id: proposal-id }) (err ERR-NO-PROPOSAL))))
      (asserts! (not (get executed proposal)) (err ERR-NO-PROPOSAL))
      (map-delete proposals { proposal-id: proposal-id })
      (ok true)
    )
  )
)

;; Deactivate a policy
(define-public (deactivate-policy (policy-id uint))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-valid-id policy-id) (err ERR-INVALID-ID))
    (let ((policy (unwrap! (map-get? active-policies { policy-id: policy-id }) (err ERR-NO-PROPOSAL))))
      (map-set active-policies
        { policy-id: policy-id }
        (merge policy { active: false })
      )
      (ok true)
    )
  )
)

;; Read-only: get proposal details
(define-read-only (get-proposal (proposal-id uint))
  (ok (default-to
        { proposer: 'SP000000000000000000002Q6VF78, description: "", yes-votes: u0, no-votes: u0, start-block: u0, end-block: u0, executed: false, policy-id: u0 }
        (map-get? proposals { proposal-id: proposal-id })
      )
  )
)

;; Read-only: get vote details
(define-read-only (get-vote (proposal-id uint) (voter principal))
  (ok (map-get? votes { proposal-id: proposal-id, voter: voter }))
)

;; Read-only: get active policy
(define-read-only (get-active-policy (policy-id uint))
  (ok (map-get? active-policies { policy-id: policy-id }))
)

;; Read-only: get admin
(define-read-only (get-admin)
  (ok (var-get admin))
)

;; Read-only: check if paused
(define-read-only (is-paused)
  (ok (var-get paused))
)