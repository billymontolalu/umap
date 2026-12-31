import type {OverviewQuery,FilteredPageQuery} from "./generated.ts";
// Compilation witnesses; never called by the runtime experiment.
export function operationTypeWitness(overview:OverviewQuery,filtered:FilteredPageQuery){
 const email:string=overview.overview[0]!.email;
 // @ts-expect-error profile is nullable in the selected result
 const bio=overview.overview[0]!.profile.bio;
 // @ts-expect-error filtered-page does not select profile
 const unselected=filtered.filteredPage[0]!.profile;
 return {email,bio,unselected};
}
