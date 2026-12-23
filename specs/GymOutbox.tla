----------------------------- MODULE GymOutbox -----------------------------
(***************************************************************************)
(* How finished workouts reach Liftwright, and how v1 history is imported. *)
(*                                                                         *)
(* Implemented by src/server/workouts.ts (completeWorkout), outbox.ts and  *)
(* importer.ts. src/server/__tests__/stateMachine.test.ts walks this same  *)
(* state graph against the real code, so change the two together.          *)
(*                                                                         *)
(* Only workouts finished in the app are modelled. Imported history is     *)
(* already finished when it arrives and queues no events.                  *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS
    Workouts,       \* workouts logged in the app
    Hashes,         \* distinct v1 exports, by source_hash
    MaxAttempts     \* failed sends before giving up

VARIABLES
    completed,      \* completed[w]: completed_at is set
    enqueued,       \* enqueued[w]: number of outbox rows for w
    status,         \* status[w]: outbox status, "none" before there is a row
    attempts,       \* attempts[w]: results recorded so far
    due,            \* due[w]: next_attempt_at has passed
    claimed,        \* claimed[w]: a sender holds the current attempt
    runs,           \* runs[h]: number of import_runs rows
    copies          \* copies[h]: times h's workouts and sets were written

outboxVars == <<completed, enqueued, status, attempts, due, claimed>>
importVars == <<runs, copies>>
vars       == <<completed, enqueued, status, attempts, due, claimed, runs, copies>>

TypeOK ==
    /\ completed \in [Workouts -> BOOLEAN]
    /\ enqueued  \in [Workouts -> Nat]
    /\ status    \in [Workouts -> {"none", "pending", "delivered", "failed"}]
    /\ attempts  \in [Workouts -> 0..MaxAttempts]
    /\ due       \in [Workouts -> BOOLEAN]
    /\ claimed   \in [Workouts -> BOOLEAN]
    /\ runs      \in [Hashes -> Nat]
    /\ copies    \in [Hashes -> Nat]

Init ==
    /\ completed = [w \in Workouts |-> FALSE]
    /\ enqueued  = [w \in Workouts |-> 0]
    /\ status    = [w \in Workouts |-> "none"]
    /\ attempts  = [w \in Workouts |-> 0]
    /\ due       = [w \in Workouts |-> FALSE]
    /\ claimed   = [w \in Workouts |-> FALSE]
    /\ runs      = [h \in Hashes |-> 0]
    /\ copies    = [h \in Hashes |-> 0]

----------------------------------------------------------------------------
(* Completing a workout. One transaction: both writes happen or neither.   *)

Complete(w) ==
    /\ ~completed[w]
    /\ completed' = [completed EXCEPT ![w] = TRUE]
    /\ enqueued'  = [enqueued EXCEPT ![w] = @ + 1]
    /\ status'    = [status EXCEPT ![w] = "pending"]
    /\ due'       = [due EXCEPT ![w] = TRUE]
    /\ UNCHANGED <<attempts, claimed, importVars>>

CompleteAgain(w) ==
    /\ completed[w]
    /\ UNCHANGED vars

----------------------------------------------------------------------------
(* Delivery. A sender that crashes is one whose result never arrives. Its  *)
(* claim is a lease, so TimePasses makes the row due again.                *)

Claim(w) ==
    /\ status[w] = "pending"
    /\ due[w]
    /\ due'     = [due EXCEPT ![w] = FALSE]
    /\ claimed' = [claimed EXCEPT ![w] = TRUE]
    /\ UNCHANGED <<completed, enqueued, status, attempts, importVars>>

Succeed(w) ==
    /\ status[w] = "pending"
    /\ claimed[w]
    /\ status'   = [status EXCEPT ![w] = "delivered"]
    /\ attempts' = [attempts EXCEPT ![w] = @ + 1]
    /\ claimed'  = [claimed EXCEPT ![w] = FALSE]
    /\ due'      = [due EXCEPT ![w] = FALSE]
    /\ UNCHANGED <<completed, enqueued, importVars>>

Fail(w) ==
    /\ status[w] = "pending"
    /\ claimed[w]
    /\ attempts' = [attempts EXCEPT ![w] = @ + 1]
    /\ status'   = [status EXCEPT ![w] =
                       IF attempts[w] + 1 >= MaxAttempts THEN "failed" ELSE "pending"]
    /\ claimed'  = [claimed EXCEPT ![w] = FALSE]
    /\ due'      = [due EXCEPT ![w] = FALSE]
    /\ UNCHANGED <<completed, enqueued, importVars>>

(* A slow sender reports an attempt that has already been recorded.        *)
StaleResult(w) ==
    /\ attempts[w] > 0
    /\ UNCHANGED vars

(* The retry backoff or a crashed sender's lease runs out.                 *)
TimePasses(w) ==
    /\ status[w] = "pending"
    /\ ~due[w]
    /\ due' = [due EXCEPT ![w] = TRUE]
    /\ UNCHANGED <<completed, enqueued, status, attempts, claimed, importVars>>

----------------------------------------------------------------------------
(* Importing v1 history. The run and its rows are one transaction.         *)

Import(h) ==
    /\ runs[h] = 0
    /\ runs'   = [runs EXCEPT ![h] = @ + 1]
    /\ copies' = [copies EXCEPT ![h] = @ + 1]
    /\ UNCHANGED outboxVars

ImportAgain(h) ==
    /\ runs[h] > 0
    /\ UNCHANGED vars

----------------------------------------------------------------------------

Next ==
    \/ \E w \in Workouts :
        \/ Complete(w) \/ CompleteAgain(w)
        \/ Claim(w) \/ Succeed(w) \/ Fail(w) \/ StaleResult(w) \/ TimePasses(w)
    \/ \E h \in Hashes : Import(h) \/ ImportAgain(h)

(* The dispatcher keeps running, and does not crash mid-send forever.      *)
Fairness ==
    \A w \in Workouts :
        /\ WF_vars(Claim(w))
        /\ WF_vars(TimePasses(w))
        /\ SF_vars(Succeed(w) \/ Fail(w))

Spec == Init /\ [][Next]_vars /\ Fairness

----------------------------------------------------------------------------
(* Safety *)

NoDuplicateOutboxEvents == \A w \in Workouts : enqueued[w] <= 1

CompletedImpliesOutboxEnqueued ==
    \A w \in Workouts :
        /\ completed[w] <=> enqueued[w] > 0
        /\ completed[w] <=> status[w] /= "none"

IdempotentImport == \A h \in Hashes : copies[h] <= 1 /\ copies[h] = runs[h]

FailedOnlyAfterMaxAttempts ==
    \A w \in Workouts : status[w] = "failed" => attempts[w] = MaxAttempts

DeliveredIsTerminal ==
    [][\A w \in Workouts : status[w] = "delivered" =>
        status'[w] = "delivered" /\ attempts'[w] = attempts[w]]_vars

(* Liveness: no finished workout is left in the queue forever.             *)
EveryEventSettles ==
    \A w \in Workouts : completed[w] ~> status[w] \in {"delivered", "failed"}

=============================================================================
