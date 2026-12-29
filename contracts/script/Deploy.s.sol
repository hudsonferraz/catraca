// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script} from "forge-std/Script.sol";
import {EntryPoint} from "@account-abstraction/contracts/core/EntryPoint.sol";
import {IEntryPoint} from "@account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {IEntryPoint as IOzEntryPoint} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";
import {CatracaAccountFactory} from "../src/account/CatracaAccountFactory.sol";
import {CatracaPaymaster} from "../src/account/CatracaPaymaster.sol";
import {MockUSD} from "../src/MockUSD.sol";
import {CatracaTicket} from "../src/CatracaTicket.sol";
import {CatracaEvents} from "../src/CatracaEvents.sol";
import {CatracaMarketplace} from "../src/CatracaMarketplace.sol";
import {CatracaGate} from "../src/CatracaGate.sol";

/// @notice Deploys the full local stack and writes addresses to `DEPLOYMENTS_OUT` (default deployments/local.json).
/// Run with `forge script script/Deploy.s.sol --broadcast --rpc-url <anvil> --private-key <anvil dev key #0>`.
contract Deploy is Script {
    struct Deployed {
        address entryPoint;
        address factory;
        address paymaster;
        address usd;
        address ticket;
        address events;
        address marketplace;
        address gate;
    }

    function run() external returns (Deployed memory d) {
        uint256 startBlock = block.number;
        vm.startBroadcast();
        EntryPoint ep = new EntryPoint();
        CatracaAccountFactory factory = new CatracaAccountFactory(IOzEntryPoint(address(ep)));
        CatracaPaymaster paymaster = new CatracaPaymaster(IEntryPoint(address(ep)), factory);
        paymaster.deposit{value: vm.envOr("PAYMASTER_DEPOSIT", uint256(1_000 ether))}();
        MockUSD usd = new MockUSD();
        CatracaTicket ticket = new CatracaTicket();
        CatracaEvents events = new CatracaEvents(ticket, usd, vm.envOr("SETTLEMENT_SECONDS", uint256(1 days)));
        CatracaMarketplace market = new CatracaMarketplace(events, ticket, usd);
        CatracaGate gate = new CatracaGate(events, ticket);
        ticket.setModules(address(events), address(market), address(gate));
        events.setMarketplace(address(market));
        vm.stopBroadcast();

        d = Deployed(
            address(ep),
            address(factory),
            address(paymaster),
            address(usd),
            address(ticket),
            address(events),
            address(market),
            address(gate)
        );
        _write(d, startBlock);
    }

    function _write(Deployed memory d, uint256 startBlock) internal {
        string memory k = "deployments";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeUint(k, "startBlock", startBlock);
        vm.serializeAddress(k, "entryPoint", d.entryPoint);
        vm.serializeAddress(k, "factory", d.factory);
        vm.serializeAddress(k, "paymaster", d.paymaster);
        vm.serializeAddress(k, "usd", d.usd);
        vm.serializeAddress(k, "ticket", d.ticket);
        vm.serializeAddress(k, "events", d.events);
        vm.serializeAddress(k, "marketplace", d.marketplace);
        string memory json = vm.serializeAddress(k, "gate", d.gate);
        vm.writeJson(json, vm.envOr("DEPLOYMENTS_OUT", string("../deployments/local.json")));
    }
}
